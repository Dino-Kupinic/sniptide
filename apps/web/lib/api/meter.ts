import "server-only"

import { apiToken, apiTokenUsageDay, paste, rateLimit } from "@workspace/db/schema"
import { inArray, sql } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { type Hit, hit, type Limit, settle } from "@/lib/rate-limit"
import { runMaintenanceWork } from "@/lib/request-admission"
import { DAY } from "@/lib/time"

import { tokenRequestLimit } from "./tokens"

const FLUSH_INTERVAL_MS = 1000

const MAX_PENDING_KEYS = 20_000

interface Window {
  stored: number
  pending: number
  resetsAt: number
}
interface MeterState {
  windows: Map<string, Window>
  usage: Map<string, { ownerId: string; tokenId: string; day: number; requests: number }>
  reads: Map<string, number>
  used: Set<string>
  opening: Map<string, Promise<Hit>>
  timer: ReturnType<typeof setInterval> | null
  flushing: Promise<void> | null
}
const globalMeter = globalThis as typeof globalThis & { __sniptideMeter?: MeterState }
globalMeter.__sniptideMeter ??= {
  windows: new Map(),
  usage: new Map(),
  reads: new Map(),
  used: new Set(),
  opening: new Map(),
  timer: null,
  flushing: null,
}
const meter = globalMeter.__sniptideMeter

function schedule() {
  if (meter.timer || process.env.NODE_ENV === "test") return
  meter.timer = setInterval(() => void flushMeter(), FLUSH_INTERVAL_MS)
  meter.timer.unref()
}

function pendingKeys() {
  return meter.windows.size + meter.usage.size + meter.reads.size + meter.used.size
}

export function meterRequestSync(
  owner: { userId: string; tokenId: string },
  nowMs = Date.now(),
): Hit | null {
  const limit = tokenRequestLimit(owner.tokenId)
  const window = meter.windows.get(limit.key)
  if (!window || nowMs >= window.resetsAt) return null
  const day = Math.floor(nowMs / DAY)
  const usageKey = `${owner.tokenId}:${day}`
  const usage = meter.usage.get(usageKey)
  if (usage) usage.requests++
  else
    meter.usage.set(usageKey, {
      ownerId: owner.userId,
      tokenId: owner.tokenId,
      day,
      requests: 1,
    })
  schedule()
  window.pending++
  if (pendingKeys() > MAX_PENDING_KEYS) void flushMeter()
  return settle([
    {
      limit,
      count: window.stored + window.pending,
      left: Math.ceil((window.resetsAt - nowMs) / 1000),
    },
  ])
}

export async function meterRequest(
  owner: { userId: string; tokenId: string },
  now = new Date(),
): Promise<Hit> {
  const limit = tokenRequestLimit(owner.tokenId)
  const day = Math.floor(now.getTime() / DAY)
  const usageKey = `${owner.tokenId}:${day}`
  const usage = meter.usage.get(usageKey)
  if (usage) usage.requests++
  else
    meter.usage.set(usageKey, {
      ownerId: owner.userId,
      tokenId: owner.tokenId,
      day,
      requests: 1,
    })
  schedule()

  let window = meter.windows.get(limit.key)
  if (window && now.getTime() >= window.resetsAt) {
    meter.windows.delete(limit.key)
    window = undefined
  }
  if (!window) {
    const opening = meter.opening.get(limit.key)
    if (opening !== undefined) {
      await opening.catch(() => null)
      return meterWindow(limit, now)
    }
    const asked = hit([limit])
    meter.opening.set(limit.key, asked)
    try {
      const counted = await asked
      const [quota] = counted.quotas
      meter.windows.set(limit.key, {
        stored: counted.allowed ? limit.max - (quota?.remaining ?? 0) : limit.max + 1,
        pending: 0,
        resetsAt: now.getTime() + (quota?.resetSeconds ?? Number(limit.windowSeconds)) * 1000,
      })
      return counted
    } finally {
      meter.opening.delete(limit.key)
    }
  }
  return meterWindow(limit, now)
}

async function meterWindow(limit: Limit, now: Date): Promise<Hit> {
  const window = meter.windows.get(limit.key)

  if (!window) return hit([limit])
  window.pending++
  if (pendingKeys() > MAX_PENDING_KEYS) void flushMeter()
  return settle([
    {
      limit,
      count: window.stored + window.pending,
      left: Math.ceil((window.resetsAt - now.getTime()) / 1000),
    },
  ])
}

export function meterReads(ids: string[]) {
  for (const id of new Set(ids)) meter.reads.set(id, (meter.reads.get(id) ?? 0) + 1)
  if (ids.length) schedule()
}

export function meterTokenUse(tokenId: string) {
  meter.used.add(tokenId)
  schedule()
}

type MeterBatch = {
  sent: Array<{
    key: string
    hits: number
    window: { stored: number; pending: number; resetsAt: number }
  }>
  usage: Array<{ ownerId: string; tokenId: string; day: number; requests: number }>
  reads: Array<{ id: string; count: number }>
  used: string[]
}

type MeterTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0]

async function flushRateWindows(tx: MeterTx, sent: MeterBatch["sent"], now: number) {
  if (!sent.length) return
  const seconds = Number(tokenRequestLimit("").windowSeconds)
  const fresh = sql`rate_limit.window_start <= now() - make_interval(secs => ${seconds}::int)`
  const rows = await tx.execute<{ key: string; count: number; left: number }>(sql`
    insert into ${rateLimit} (key, count)
    select key, hits from json_to_recordset(${JSON.stringify(
      sent.map(({ key, hits }) => ({ key, hits })),
    )}::text::json) as counted(key text, hits int)
    on conflict (key) do update set
      count = case when ${fresh} then excluded.count else rate_limit.count + excluded.count end,
      window_start = case when ${fresh} then now() else rate_limit.window_start end
    returning key, count,
      ceil(extract(epoch from (window_start + make_interval(secs => ${seconds}::int) - now())))::int as left`)
  for (const row of rows) {
    const window = meter.windows.get(row.key)
    if (!window) continue
    window.stored = row.count
    window.resetsAt = now + Math.max(1, row.left) * 1000
  }
}

async function flushUsageAndReads(tx: MeterTx, batch: MeterBatch, now: number) {
  if (batch.usage.length) {
    await tx.execute(sql`
      insert into ${apiTokenUsageDay} (owner_id, token_id, day, requests)
      select counted.owner_id, counted.token_id::uuid, counted.day, counted.requests
      from json_to_recordset(${JSON.stringify(
        batch.usage.map((row) => ({
          owner_id: row.ownerId,
          token_id: row.tokenId,
          day: row.day,
          requests: row.requests,
        })),
      )}::text::json) as counted(owner_id text, token_id text, day int, requests bigint)
      where exists (select 1 from "user" where id = counted.owner_id)
      on conflict (owner_id, day, token_id)
      do update set requests = api_token_usage_day.requests + excluded.requests`)
  }
  if (batch.reads.length) {
    await tx.execute(sql`
      update ${paste} set agent_reads = agent_reads + counted.count
      from json_to_recordset(${JSON.stringify(batch.reads)}::text::json) as counted(id uuid, count int)
      where paste.id = counted.id`)
  }
  if (batch.used.length) {
    await tx
      .update(apiToken)
      .set({ lastUsedAt: new Date(now) })
      .where(inArray(apiToken.id, batch.used))
  }
}

async function flushMeterBatch(batch: MeterBatch, now: number) {
  await runMaintenanceWork(() =>
    getDb().transaction(async (tx) => {
      await flushRateWindows(tx, batch.sent, now)
      await flushUsageAndReads(tx, batch, now)
    }),
  )
}

function restoreMeterBatch(batch: MeterBatch) {
  for (const { window, hits } of batch.sent) window.pending += hits
  for (const row of batch.usage) {
    const key = `${row.tokenId}:${row.day}`
    const kept = meter.usage.get(key)
    if (kept) kept.requests += row.requests
    else meter.usage.set(key, row)
  }
  for (const { id, count } of batch.reads) meter.reads.set(id, (meter.reads.get(id) ?? 0) + count)
  for (const id of batch.used) meter.used.add(id)
}

async function write() {
  const sent = [...meter.windows.entries()]
    .filter(([, window]) => window.pending > 0)
    .map(([key, window]) => ({ key, hits: window.pending, window }))
  const batch: MeterBatch = {
    sent,
    usage: [...meter.usage.values()],
    reads: [...meter.reads.entries()].map(([id, count]) => ({ id, count })),
    used: [...meter.used],
  }
  meter.usage = new Map()
  meter.reads = new Map()
  meter.used = new Set()
  for (const { window, hits } of sent) window.pending -= hits
  if (!sent.length && !batch.usage.length && !batch.reads.length && !batch.used.length) return
  const now = Date.now()
  try {
    await flushMeterBatch(batch, now)
  } catch {
    restoreMeterBatch(batch)
    console.error(JSON.stringify({ event: "meter_flush_failed" }))
  }
  for (const [key, window] of meter.windows) {
    if (window.pending === 0 && now >= window.resetsAt) meter.windows.delete(key)
  }
}

export async function flushMeter() {
  while (meter.flushing !== null) await meter.flushing
  meter.flushing = write().finally(() => {
    meter.flushing = null
  })
  await meter.flushing
}

export function resetMeter() {
  meter.windows.clear()
  meter.usage.clear()
  meter.reads.clear()
  meter.used.clear()
}

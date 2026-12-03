import "server-only"

import { AsyncLocalStorage } from "node:async_hooks"

import { rateLimit } from "@workspace/db/schema"
import { eq, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import { runMaintenanceWork } from "@/lib/request-admission"
import type { Seconds } from "@/lib/time"

// Fixed-window counters in Postgres, so the limits hold across server instances and restarts. One
// atomic upsert per hit means simultaneous requests can't all slip under the limit. Old counters
// are cleared by the scheduled purge (lib/pastes/purge.ts).

export interface Limit {
  policy?: string
  key: string
  max: number
  windowSeconds: Seconds
}

export interface Quota {
  policy: string
  limit: number
  remaining: number
  resetSeconds: number
  windowSeconds: number
}

export type Hit = ({ allowed: true } | { allowed: false; retryAfterSeconds: number }) & {
  quotas: Quota[]
}

export const requestQuotas = new AsyncLocalStorage<Map<string, Quota>>()

export function quotaHeaders(quotas: Iterable<Quota>) {
  const values = [...quotas]
  return {
    "ratelimit-policy": values
      .map((q) => `"${q.policy}";q=${q.limit};w=${q.windowSeconds}`)
      .join(", "),
    ratelimit: values.map((q) => `"${q.policy}";r=${q.remaining};t=${q.resetSeconds}`).join(", "),
  }
}

// Turns counted hits into the verdict, and records each named quota for the response headers.
export function settle(counted: { limit: Limit; count: number; left: number }[]): Hit {
  let retryAfterSeconds = 0
  const quotas: Quota[] = []
  for (const { limit, count, left } of counted) {
    if (limit.policy) {
      const quota = {
        policy: limit.policy,
        limit: limit.max,
        remaining: Math.max(0, limit.max - count),
        resetSeconds: Math.max(1, left),
        windowSeconds: Number(limit.windowSeconds),
      }
      quotas.push(quota)
      requestQuotas.getStore()?.set(limit.policy, quota)
    }
    if (count > limit.max) retryAfterSeconds = Math.max(retryAfterSeconds, left, 1)
  }
  return retryAfterSeconds > 0
    ? { allowed: false, retryAfterSeconds, quotas }
    : { allowed: true, quotas }
}

async function hitOne(limit: Limit) {
  const db = getDb()
  const window = Number(limit.windowSeconds)
  const fresh = sql`${rateLimit.windowStart} <= now() - make_interval(secs => ${window}::int)`
  const [row] = await db
    .insert(rateLimit)
    .values({ key: limit.key, count: 1 })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: {
        count: sql`CASE WHEN ${fresh} THEN 1 ELSE ${rateLimit.count} + 1 END`,
        windowStart: sql`CASE WHEN ${fresh} THEN now() ELSE ${rateLimit.windowStart} END`,
      },
    })
    .returning({
      count: rateLimit.count,
      left: sql<number>`ceil(extract(epoch from (${rateLimit.windowStart} + make_interval(secs => ${window}::int) - now())))::int`,
    })
  if (!row) throw new Error("The rate-limit counter wasn't returned.")
  return row
}

// Counts one hit against every limit and says whether all of them still have room. The hit is
// counted even when it is refused, so retrying while limited doesn't earn extra attempts.
export async function hit(limits: Limit[]): Promise<Hit> {
  const counted: Parameters<typeof settle>[0] = []

  for (const limit of limits) {
    const row = await hitOne(limit)
    counted.push({ limit, ...row })
  }

  return settle(counted)
}

// Gives back one hit, for an attempt that turned out to be fine (a correct password).
export async function refund(limits: Limit[]) {
  const db = getDb()
  for (const { key } of limits) {
    await db
      .update(rateLimit)
      .set({ count: sql`GREATEST(${rateLimit.count} - 1, 0)` })
      .where(eq(rateLimit.key, key))
  }
}

// Metered fixed-window counters: the first hit of a window syncs with Postgres, subsequent hits in
// the same window count in memory without blocking on a database write, and deltas flush in one
// batched upsert every second.
const METER_FLUSH_MS = 1000
const METER_MAX_KEYS = 20_000

interface MeteredWindow {
  stored: number
  pending: number
  resetsAt: number
  windowSeconds: number
}

interface MeteredState {
  windows: Map<string, MeteredWindow>
  opening: Map<string, Promise<Hit>>
  timer: ReturnType<typeof setInterval> | null
  flushing: Promise<void> | null
}

const globalLimits = globalThis as typeof globalThis & { __sniptideRateMeter?: MeteredState }
globalLimits.__sniptideRateMeter ??= {
  windows: new Map(),
  opening: new Map(),
  timer: null,
  flushing: null,
}
const rateMeter = globalLimits.__sniptideRateMeter

function scheduleRateFlush() {
  if (rateMeter.timer || process.env.NODE_ENV === "test") return
  rateMeter.timer = setInterval(() => void flushRateLimitCache(), METER_FLUSH_MS)
  rateMeter.timer.unref()
}

async function flushRateLimitCache() {
  while (rateMeter.flushing) await rateMeter.flushing
  const now = Date.now()
  const sent = [...rateMeter.windows.entries()]
    .filter(([, window]) => window.pending > 0)
    .map(([key, window]) => ({ key, hits: window.pending, window }))
  if (!sent.length) {
    for (const [key, window] of rateMeter.windows)
      if (window.pending === 0 && now >= window.resetsAt) rateMeter.windows.delete(key)
    return
  }
  for (const { window, hits } of sent) window.pending -= hits
  rateMeter.flushing = Promise.resolve(
    runMaintenanceWork(async () => {
      try {
        const byWindow = new Map<number, typeof sent>()
        for (const item of sent) {
          const group = byWindow.get(item.window.windowSeconds)
          if (group) group.push(item)
          else byWindow.set(item.window.windowSeconds, [item])
        }
        for (const [windowSeconds, group] of byWindow) {
          const fresh = sql`rate_limit.window_start <= now() - make_interval(secs => ${windowSeconds}::int)`
          const rows = await getDb().execute<{ key: string; count: number; left: number }>(sql`
          insert into ${rateLimit} (key, count)
          select key, hits from json_to_recordset(${JSON.stringify(
            group.map(({ key, hits }) => ({ key, hits })),
          )}::text::json) as counted(key text, hits int)
          on conflict (key) do update set
            count = case when ${fresh} then excluded.count else rate_limit.count + excluded.count end,
            window_start = case when ${fresh} then now() else rate_limit.window_start end
          returning key, count,
            ceil(extract(epoch from (window_start + make_interval(secs => ${windowSeconds}::int) - now())))::int as left`)
          for (const row of rows) {
            const window = rateMeter.windows.get(row.key)
            if (!window) continue
            window.stored = row.count
            window.resetsAt = now + Math.max(1, row.left) * 1000
          }
        }
      } catch {
        for (const { window, hits } of sent) window.pending += hits
      }
      for (const [key, window] of rateMeter.windows)
        if (window.pending === 0 && now >= window.resetsAt) rateMeter.windows.delete(key)
    }),
  ).finally(() => {
    rateMeter.flushing = null
  })
  await rateMeter.flushing
}

export function resetRateLimitCache() {
  rateMeter.windows.clear()
  rateMeter.opening.clear()
}

export async function hitMetered(limit: Limit): Promise<Hit> {
  if (process.env.NODE_ENV === "test") return settle([{ limit, ...(await hitOne(limit)) }])
  const now = Date.now()
  let window = rateMeter.windows.get(limit.key)
  if (window && now >= window.resetsAt) {
    rateMeter.windows.delete(limit.key)
    window = undefined
  }
  if (!window) {
    const opening = rateMeter.opening.get(limit.key)
    if (opening) {
      await opening.catch(() => {})
      return meterWindowHit(limit, now)
    }
    const asked = (async () => {
      const row = await hitOne(limit)
      const windowSeconds = Number(limit.windowSeconds)
      if (rateMeter.windows.size >= METER_MAX_KEYS) {
        const oldest = rateMeter.windows.keys().next().value
        if (oldest) rateMeter.windows.delete(oldest)
      }
      rateMeter.windows.set(limit.key, {
        stored: row.count,
        pending: 0,
        resetsAt: now + Math.max(1, row.left) * 1000,
        windowSeconds,
      })
      scheduleRateFlush()
      return settle([{ limit, ...row }])
    })()
    rateMeter.opening.set(limit.key, asked)
    try {
      return await asked
    } finally {
      rateMeter.opening.delete(limit.key)
    }
  }
  return meterWindowHit(limit, now)
}

async function meterWindowHit(limit: Limit, now: number): Promise<Hit> {
  const window = rateMeter.windows.get(limit.key)
  if (!window) return hit([limit])
  window.pending++
  scheduleRateFlush()
  if (rateMeter.windows.size > METER_MAX_KEYS) void flushRateLimitCache()
  return settle([
    {
      limit,
      count: window.stored + window.pending,
      left: Math.max(1, Math.ceil((window.resetsAt - now) / 1000)),
    },
  ])
}

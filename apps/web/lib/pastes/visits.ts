import "server-only"

import { performance } from "node:perf_hooks"

import { envInteger } from "@workspace/db/config"
import { paste, pasteViewDay, pasteVisit } from "@workspace/db/schema"
import { asc, inArray, sql } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { captureServerError } from "@/lib/error-tracking"
import { recordNotifications } from "@/lib/notifications/record"
import { recordMaintenance, recordMetric } from "@/lib/telemetry"

const VISIT_LOCK = 0x5e1d_7a20
const INTERVAL_MS = 1000
const MAX_BUFFERED_PASTES = 50_000

interface BufferedVisitState {
  counts: Map<string, VisitGroup>
  oldestAt: number
}

const jobs = globalThis as typeof globalThis & {
  __sniptideVisitSchedule?: Promise<void>
  __sniptideVisitTimer?: ReturnType<typeof setInterval>
  __sniptideVisitHealth?: VisitQueueHealth
  __sniptideBufferedVisits?: BufferedVisitState
}

interface VisitQueueHealth {
  backlog: number
  oldestAgeMs: number
  sampledAt: number
  lastSuccessAt: number
  lastFailureAt: number
  failed: boolean
}

function bufferedVisits(): BufferedVisitState {
  jobs.__sniptideBufferedVisits ??= { counts: new Map(), oldestAt: 0 }
  return jobs.__sniptideBufferedVisits
}

// Aggregates ordinary visits accepted by the production origin fast-path in memory by
// (pasteId, day) so high-concurrency reads flush in the same batched UPDATE once per second
// with O(distinct pastes) memory and zero paste_visit row churn.
export function enqueueBufferedVisit(pasteId: string, day: number, now = Date.now()) {
  const buffer = bufferedVisits()
  let group = buffer.counts.get(pasteId)
  if (!group) {
    if (buffer.counts.size >= MAX_BUFFERED_PASTES) return
    group = { total: 0, days: new Map() }
    buffer.counts.set(pasteId, group)
  }
  group.total++
  group.days.set(day, (group.days.get(day) ?? 0) + 1)
  if (buffer.oldestAt === 0 || now < buffer.oldestAt) buffer.oldestAt = now
}

function takeBufferedVisits(): { counts: Map<string, VisitGroup>; oldestAt: number } {
  const buffer = bufferedVisits()
  if (buffer.counts.size === 0) return { counts: new Map(), oldestAt: 0 }
  const snapshot = { counts: buffer.counts, oldestAt: buffer.oldestAt }
  buffer.counts = new Map()
  buffer.oldestAt = 0
  return snapshot
}

function mergeGroupInto(target: Map<string, VisitGroup>, pasteId: string, incoming: VisitGroup) {
  const existing = target.get(pasteId)
  if (!existing) {
    target.set(pasteId, { total: incoming.total, days: new Map(incoming.days) })
    return
  }
  existing.total += incoming.total
  for (const [day, count] of incoming.days) {
    existing.days.set(day, (existing.days.get(day) ?? 0) + count)
  }
}

function restoreBufferedVisits(snapshot: { counts: Map<string, VisitGroup>; oldestAt: number }) {
  if (snapshot.counts.size === 0) return
  const buffer = bufferedVisits()
  for (const [pasteId, incoming] of snapshot.counts) {
    if (!buffer.counts.has(pasteId) && buffer.counts.size >= MAX_BUFFERED_PASTES) continue
    mergeGroupInto(buffer.counts, pasteId, incoming)
  }
  if (snapshot.oldestAt > 0 && (buffer.oldestAt === 0 || snapshot.oldestAt < buffer.oldestAt)) {
    buffer.oldestAt = snapshot.oldestAt
  }
}

function health() {
  jobs.__sniptideVisitHealth ??= {
    backlog: 0,
    oldestAgeMs: 0,
    sampledAt: 0,
    lastSuccessAt: 0,
    lastFailureAt: 0,
    failed: false,
  }
  return jobs.__sniptideVisitHealth
}

export function visitQueueSnapshot() {
  const state = health()
  const now = Date.now()
  const dbOldestAgeMs =
    state.backlog > 0 ? state.oldestAgeMs + Math.max(0, now - state.sampledAt) : 0
  const buffer = bufferedVisits()
  const bufferedAgeMs =
    buffer.counts.size > 0 && buffer.oldestAt > 0 ? Math.max(0, now - buffer.oldestAt) : 0
  return {
    ...state,
    oldestAgeMs: Math.max(dbOldestAgeMs, bufferedAgeMs),
  }
}

export function visitQueuePressure() {
  const state = visitQueueSnapshot()
  return (
    state.failed ||
    state.oldestAgeMs > envInteger("VISIT_QUEUE_MAX_LAG_MS", 30_000, 1000, 3_600_000) ||
    state.backlog >= envInteger("VISIT_QUEUE_MAX_BACKLOG", 10_000, 1, 1_000_000)
  )
}

async function sampleQueue(drained: boolean) {
  const limit = envInteger("VISIT_QUEUE_MAX_BACKLOG", 10_000, 1, 1_000_000)
  const [sample] = await getDb().execute<{ backlog: number; oldest: string | null }>(sql`
    SELECT count(*)::int AS backlog, min(accepted_at)::text AS oldest
    FROM (SELECT accepted_at FROM paste_visit ORDER BY accepted_at, id LIMIT ${limit}) pending`)
  const now = Date.now()
  Object.assign(health(), {
    backlog: sample?.backlog ?? 0,
    oldestAgeMs: sample?.oldest ? Math.max(0, now - new Date(sample.oldest).getTime()) : 0,
    sampledAt: now,
    lastSuccessAt: drained ? now : health().lastSuccessAt,
    failed: false,
  })
  recordMaintenance({
    visitsBacklog: health().backlog,
    visitsOldestAgeMs: health().oldestAgeMs,
    visitsLastSuccessAt: health().lastSuccessAt,
    visitsSampledAt: now,
    visitsFailed: false,
  })
}

function crossedMilestones(before: number, after: number) {
  const counts: number[] = []
  for (let power = 10; power <= after; power *= 10) {
    for (const count of [power, power * 5]) {
      if (count > before && count <= after) counts.push(count)
    }
  }
  return counts
}

type VisitGroup = { total: number; days: Map<number, number> }

function groupPendingVisits(pending: Array<{ pasteId: string; day: number }>) {
  const grouped = new Map<string, VisitGroup>()
  for (const visit of pending) {
    const group = grouped.get(visit.pasteId) ?? { total: 0, days: new Map<number, number>() }
    group.total++
    group.days.set(visit.day, (group.days.get(visit.day) ?? 0) + 1)
    grouped.set(visit.pasteId, group)
  }
  return grouped
}

type VisitTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0]

function collectDaysAndNotices(
  sorted: Array<[string, VisitGroup]>,
  updatedById: Map<string, { id: string; owner_id: string; views: number }>,
) {
  const dayRows: Array<{ paste_id: string; day: number; views: number }> = []
  const notices: Array<{
    userId: string
    kind: "views"
    pasteId: string
    count: number
    dedupeKey: string
  }> = []
  for (const [pasteId, group] of sorted) {
    const updated = updatedById.get(pasteId)
    if (!updated) continue
    for (const [day, views] of [...group.days].sort(([a], [b]) => a - b)) {
      dayRows.push({ paste_id: pasteId, day, views })
    }
    for (const count of crossedMilestones(updated.views - group.total, updated.views)) {
      notices.push({
        userId: updated.owner_id,
        kind: "views",
        pasteId,
        count,
        dedupeKey: `views:${pasteId}:${count}`,
      })
    }
  }
  return { dayRows, notices }
}

async function applyGroupedVisits(tx: VisitTx, grouped: Map<string, VisitGroup>) {
  if (grouped.size === 0) return
  const sorted = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))
  const totalsPayload = JSON.stringify(sorted.map(([id, group]) => ({ id, total: group.total })))
  // Acquire locks in sorted paste_id order in a single statement, then update all counts at once.
  const updatedRows = await tx.execute<{ id: string; owner_id: string; views: number }>(sql`
    WITH deltas AS (
      SELECT id::uuid AS id, total::int AS total
      FROM json_to_recordset(${totalsPayload}::text::json) AS d(id text, total int)
    ),
    locked AS (
      SELECT p.id FROM ${paste} p
      JOIN deltas d ON d.id = p.id
      ORDER BY p.id
      FOR UPDATE
    )
    UPDATE ${paste} p
    SET views = p.views + d.total,
        unique_views = p.unique_views + d.total
    FROM deltas d
    JOIN locked l ON l.id = d.id
    WHERE p.id = d.id
    RETURNING p.id, p.owner_id, p.views`)

  const updatedById = new Map(updatedRows.map((row) => [row.id, row]))
  const { dayRows, notices } = collectDaysAndNotices(sorted, updatedById)
  if (dayRows.length > 0) {
    await tx.execute(sql`
      INSERT INTO ${pasteViewDay} (paste_id, day, views)
      SELECT row.paste_id::uuid, row.day, row.views
      FROM json_to_recordset(${JSON.stringify(dayRows)}::text::json)
        AS row(paste_id text, day int, views int)
      ON CONFLICT (paste_id, day)
      DO UPDATE SET views = ${pasteViewDay.views} + EXCLUDED.views`)
  }
  if (notices.length > 0) {
    await recordNotifications(tx, notices)
  }
}

async function applyVisitBatch(batchSize: number) {
  const buffered = takeBufferedVisits()
  try {
    const result = await getDb().transaction(async (tx) => {
      const [lock] = await tx.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(${VISIT_LOCK}) AS locked`,
      )
      if (!lock?.locked) return null
      const pending = await tx
        .select()
        .from(pasteVisit)
        .orderBy(asc(pasteVisit.acceptedAt), asc(pasteVisit.id))
        .limit(batchSize)
      const grouped = groupPendingVisits(pending)
      let bufferedTotal = 0
      for (const [pasteId, incoming] of buffered.counts) {
        bufferedTotal += incoming.total
        mergeGroupInto(grouped, pasteId, incoming)
      }
      await applyGroupedVisits(tx, grouped)
      if (pending.length) {
        await tx.delete(pasteVisit).where(
          inArray(
            pasteVisit.id,
            pending.map((row) => row.id),
          ),
        )
      }
      return { consumed: pending.length + bufferedTotal, pastes: grouped.size }
    })
    if (result === null) restoreBufferedVisits(buffered)
    return result
  } catch (error) {
    restoreBufferedVisits(buffered)
    throw error
  }
}

export async function drainVisits(options: { batchSize?: number } = {}) {
  const started = performance.now()
  const batchSize = options.batchSize ?? envInteger("VISIT_DRAIN_BATCH_SIZE", 500, 1, 5000)
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 5000) {
    throw new RangeError("Visit drain batch size must be between 1 and 5000.")
  }
  try {
    const result = await applyVisitBatch(batchSize)
    await sampleQueue(result !== null)
    recordMetric("maintenance:visits", performance.now() - started)
    return result
  } catch (error) {
    Object.assign(health(), { failed: true, lastFailureAt: Date.now() })
    recordMaintenance({ visitsFailed: true, visitsLastFailureAt: health().lastFailureAt })
    recordMetric("maintenance:visits", performance.now() - started, true)
    throw error
  }
}

export function scheduleVisitDrain(runDrain: typeof drainVisits = drainVisits): Promise<void> {
  if (jobs.__sniptideVisitSchedule !== undefined) return jobs.__sniptideVisitSchedule
  jobs.__sniptideVisitSchedule = (async () => {
    await runDrain()
    let running = false
    jobs.__sniptideVisitTimer = setInterval(async () => {
      if (running) return
      running = true
      try {
        await runDrain()
      } catch (error) {
        console.error("Visit drain failed", error)
        await captureServerError(error, { source: "job", job: "visits" })
      } finally {
        running = false
      }
    }, INTERVAL_MS)
    jobs.__sniptideVisitTimer.unref()
  })().catch((error) => {
    jobs.__sniptideVisitSchedule = undefined
    throw error
  })
  return jobs.__sniptideVisitSchedule
}

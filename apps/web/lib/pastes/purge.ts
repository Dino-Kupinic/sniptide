import "server-only"

import { performance } from "node:perf_hooks"

import { envInteger } from "@workspace/db/config"
import { sql } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { READ_RETENTION_DAYS, UNREAD_RETENTION_DAYS } from "@/lib/notifications/retention"
import { recordMaintenance, recordMetric } from "@/lib/telemetry"
import { DAY } from "@/lib/time"

const HIGHLIGHT_RETENTION_DAYS = 30
export const TRASH_DAYS = 30
const PURGE_LOCK = 0x5e1d_7a1d

type PurgeTx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0]
type PurgeParams = { now: Date; batch: number; day: number; analyticsDay: number }

async function purgePasteAndAnalytics(tx: PurgeTx, { now, batch, day, analyticsDay }: PurgeParams) {
  const cutoff = new Date(now.getTime() - 30 * DAY).toISOString()
  const trashed = await tx.execute(
    sql`DELETE FROM paste WHERE id IN (SELECT id FROM paste WHERE deleted_at < ${cutoff} AND legal_hold_case IS NULL ORDER BY deleted_at, id LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  const expired = await tx.execute(
    sql`DELETE FROM paste WHERE id IN (SELECT id FROM paste WHERE expires_at < ${cutoff} AND deleted_at IS NULL AND legal_hold_case IS NULL ORDER BY expires_at, id LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  const days = await tx.execute(
    sql`DELETE FROM paste_view_day WHERE (paste_id, day) IN (SELECT paste_id, day FROM paste_view_day WHERE day < ${day} ORDER BY day, paste_id LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING day`,
  )
  const stats = await tx.execute(
    sql`DELETE FROM paste_stats_day WHERE (paste_id, day) IN (SELECT paste_id, day FROM paste_stats_day WHERE day < ${analyticsDay} ORDER BY day, paste_id LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING day`,
  )
  const breakdown = await tx.execute(
    sql`DELETE FROM paste_breakdown_day WHERE (paste_id, day, dimension, key) IN (SELECT paste_id, day, dimension, key FROM paste_breakdown_day WHERE day < ${analyticsDay} ORDER BY day, paste_id LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING day`,
  )
  const activity = await tx.execute(
    sql`DELETE FROM account_activity_day WHERE (owner_id, day, surface) IN (SELECT owner_id, day, surface FROM account_activity_day WHERE day < ${Math.floor(now.getTime() / DAY) - 90} ORDER BY day LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING day`,
  )
  return {
    trashed: trashed.length,
    expired: expired.length,
    days: days.length + stats.length + breakdown.length + activity.length,
    full: [trashed, expired, days, stats, breakdown, activity].some(
      (rows) => rows.length === batch,
    ),
  }
}

async function purgeSupportTables(tx: PurgeTx, now: Date, batch: number) {
  const nowIso = now.toISOString()
  const oneDayAgoIso = new Date(now.getTime() - DAY).toISOString()
  const limits = await tx.execute(
    sql`DELETE FROM rate_limit WHERE key IN (SELECT key FROM rate_limit WHERE window_start < ${oneDayAgoIso} ORDER BY window_start LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING key`,
  )
  const highlights = await tx.execute(
    sql`DELETE FROM highlight_cache WHERE key IN (SELECT key FROM highlight_cache WHERE created_at < ${new Date(now.getTime() - HIGHLIGHT_RETENTION_DAYS * DAY).toISOString()} ORDER BY created_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING key`,
  )
  const receipts = await tx.execute(
    sql`DELETE FROM api_receipt WHERE (token_id, key) IN (SELECT token_id, key FROM api_receipt WHERE expires_at < ${nowIso} ORDER BY expires_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING key`,
  )
  const auth = await tx.execute(
    sql`DELETE FROM auth_rate_limit WHERE id IN (SELECT id FROM auth_rate_limit WHERE last_request < ${now.getTime() - DAY} ORDER BY last_request LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  const notices = await tx.execute(
    sql`DELETE FROM notification WHERE id IN (SELECT id FROM notification WHERE read_at < ${new Date(now.getTime() - READ_RETENTION_DAYS * DAY).toISOString()} OR created_at < ${new Date(now.getTime() - UNREAD_RETENTION_DAYS * DAY).toISOString()} ORDER BY created_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  const codes = await tx.execute(
    sql`DELETE FROM oauth_code WHERE hash IN (SELECT hash FROM oauth_code WHERE expires_at < ${nowIso} ORDER BY expires_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING hash`,
  )
  const grants = await tx.execute(
    sql`DELETE FROM api_token WHERE id IN (SELECT id FROM api_token WHERE client_id IS NOT NULL AND refresh_expires_at < ${nowIso} ORDER BY refresh_expires_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  const clients = await tx.execute(
    sql`DELETE FROM oauth_client WHERE id IN (SELECT id FROM oauth_client c WHERE created_at < ${oneDayAgoIso} AND NOT EXISTS (SELECT 1 FROM api_token t WHERE t.client_id = c.id) AND NOT EXISTS (SELECT 1 FROM oauth_code o WHERE o.client_id = c.id) ORDER BY created_at LIMIT ${batch} FOR UPDATE SKIP LOCKED) RETURNING id`,
  )
  return [limits, auth, notices, receipts, highlights, codes, grants, clients].some(
    (rows) => rows.length === batch,
  )
}

async function runPurgeBatch(params: PurgeParams) {
  return getDb().transaction(async (tx) => {
    const [lock] = await tx.execute<{ locked: boolean }>(
      sql`SELECT pg_try_advisory_xact_lock(${PURGE_LOCK}) AS locked`,
    )
    if (!lock?.locked) return null
    const core = await purgePasteAndAnalytics(tx, params)
    const supportFull = await purgeSupportTables(tx, params.now, params.batch)
    return { ...core, full: core.full || supportFull }
  })
}

export async function purgeStaleData(now = new Date()) {
  const started = performance.now()
  const budget = envInteger("PURGE_TIME_BUDGET_MS", 2000, 100, 60000)
  const batch = envInteger("PURGE_BATCH_SIZE", 500, 1, 5000)
  const retention = envInteger("VIEW_HISTORY_RETENTION_DAYS", 90, 60, 3650)
  const analyticsDay =
    Math.floor(now.getTime() / DAY) - envInteger("ANALYTICS_RETENTION_DAYS", 180, 180, 3650)
  const day = Math.floor(now.getTime() / DAY) - retention
  const totals = { trashed: 0, expired: 0 }
  let history = 0
  let batches = 0
  let exhausted = false
  try {
    do {
      const result = await runPurgeBatch({ now, batch, day, analyticsDay })
      if (!result) return batches > 0 ? totals : null
      batches++
      totals.trashed += result.trashed
      totals.expired += result.expired
      history += result.days
      if (!result.full) {
        exhausted = true
        break
      }
    } while (performance.now() - started < budget)
    return totals
  } finally {
    const durationMs = performance.now() - started
    const summary = { durationMs, batches, ...totals, historyRows: history, exhausted }
    recordMetric("maintenance:purge", durationMs)
    recordMaintenance({ lastRunAt: Date.now(), ...summary })
    console.info(JSON.stringify({ event: "purge", ...summary }))
  }
}

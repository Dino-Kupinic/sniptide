import "server-only"

import { allowedPaste } from "@workspace/db/moderation"
import { collection as collectionTable, paste as pasteTable } from "@workspace/db/schema"
import { and, eq, isNull, type SQL, sql } from "drizzle-orm"
import { getDb } from "@/lib/db"
import type { AnalyticsQuery, MetricId } from "./analytics"

const TOP_PASTES = 5
export const REFERRERS = 5
export const COUNTRIES = 9
const LANGUAGES = 9

type Totals = Record<MetricId, number>
const emptyTotals = (): Totals => ({ views: 0, unique: 0, copies: 0, raw: 0 })

export type SeriesRow = {
  slot: number
  views: number
  uniques: number
  raw: number
  copies: number
}

export type BreakdownRow = {
  dimension: "referrer" | "country" | "device"
  key: string
  hits: number
  keys: number
  total: number
}

export interface Series {
  rows: Map<number, SeriesRow>
  total: Totals
  before: Totals
}

function addTotals(into: Totals, row: Omit<SeriesRow, "slot">) {
  into.views += row.views
  into.unique += row.uniques
  into.copies += row.copies
  into.raw += row.raw
}

function pasteIds(viewer: string | null, narrow?: SQL) {
  if (!viewer) return sql`SELECT id FROM paste WHERE false`
  return sql`SELECT id FROM paste WHERE owner_id = ${viewer} AND ${allowedPaste()} AND deleted_at IS NULL${
    narrow ? sql` AND ${narrow}` : sql``
  }`
}

export async function resolveScope(viewer: string | null, query: AnalyticsQuery) {
  const db = getDb()
  const all = { scope: null, ids: pasteIds(viewer) }
  if (!viewer) return all
  if (query.paste) {
    const [found] = await db
      .select({ id: pasteTable.id, slug: pasteTable.slug, title: pasteTable.title })
      .from(pasteTable)
      .where(
        and(
          allowedPaste(),
          eq(pasteTable.ownerId, viewer),
          isNull(pasteTable.deletedAt),
          eq(pasteTable.slug, query.paste),
        ),
      )
    if (found) {
      return {
        scope: { type: "paste" as const, slug: found.slug, title: found.title },
        ids: pasteIds(viewer, sql`id = ${found.id}`),
      }
    }
  }
  if (query.collection) {
    const [found] = await db
      .select({ slug: collectionTable.slug, name: collectionTable.name })
      .from(collectionTable)
      .where(and(eq(collectionTable.ownerId, viewer), eq(collectionTable.slug, query.collection)))
    if (found) {
      return {
        scope: { type: "collection" as const, slug: found.slug, title: found.name },
        ids: pasteIds(viewer, sql`collection = ${found.slug}`),
      }
    }
  }
  return all
}

export async function firstUnrolledDay() {
  const [row] = await getDb().execute<{ finalized: number | null }>(
    sql`SELECT finalized_day AS finalized FROM analytics_rollup WHERE id = 1`,
  )
  return row?.finalized == null ? 0 : row.finalized + 1
}

export async function dailySeries(rows: SQL, first: number): Promise<Series> {
  const found = await getDb().execute<SeriesRow>(sql`
    SELECT day AS slot, sum(views)::int AS views, sum(uniques)::int AS uniques,
      sum(raw)::int AS raw, sum(copies)::int AS copies
    FROM (${rows}) r GROUP BY day`)
  const series: Series = { rows: new Map(), total: emptyTotals(), before: emptyTotals() }
  for (const row of found) {
    series.rows.set(row.slot, row)
    addTotals(row.slot >= first ? series.total : series.before, row)
  }
  return series
}

export async function hourlyRows(from: number, to: number, ids: SQL) {
  return getDb().execute<SeriesRow>(sql`
    SELECT floor(extract(epoch FROM e.at) / 3600)::int AS slot,
      (count(*) FILTER (WHERE e.kind = 'view'))::int AS views,
      (count(DISTINCT (e.paste_id, e.visitor)) FILTER (WHERE e.kind = 'view'))::int AS uniques,
      (count(*) FILTER (WHERE e.kind = 'raw'))::int AS raw,
      (count(*) FILTER (WHERE e.kind = 'copy'))::int AS copies
    FROM paste_event e
    WHERE e.at >= ${new Date(from).toISOString()} AND e.at < ${new Date(to).toISOString()}
      AND e.paste_id IN (${ids})
    GROUP BY 1`)
}

export async function hourlySeries(
  prevStart: number,
  start: number,
  end: number,
  ids: SQL,
): Promise<Series> {
  const db = getDb()
  const events = sql`FROM paste_event e
    WHERE e.at >= ${new Date(prevStart).toISOString()} AND e.at < ${new Date(end).toISOString()}
      AND e.paste_id IN (${ids})`
  const counts = sql`
      (count(*) FILTER (WHERE e.kind = 'view'))::int AS views,
      (count(DISTINCT (e.paste_id, e.visitor)) FILTER (WHERE e.kind = 'view'))::int AS uniques,
      (count(*) FILTER (WHERE e.kind = 'raw'))::int AS raw,
      (count(*) FILTER (WHERE e.kind = 'copy'))::int AS copies`
  const [hours, windows] = await Promise.all([
    hourlyRows(prevStart, end, ids),
    db.execute<Omit<SeriesRow, "slot"> & { recent: boolean }>(sql`
      SELECT (e.at >= ${new Date(start).toISOString()}) AS recent, ${counts}
      ${events} GROUP BY 1`),
  ])
  const series: Series = {
    rows: new Map(hours.map((row) => [row.slot, row])),
    total: emptyTotals(),
    before: emptyTotals(),
  }
  for (const row of windows) addTotals(row.recent ? series.total : series.before, row)
  return series
}

export async function topPastes(rows: SQL) {
  const found = await getDb().execute<{
    slug: string
    title: string
    language: string
    views: number
    uniques: number
  }>(sql`
    SELECT p.slug, p.title, coalesce(f.language, 'text') AS language,
      sum(r.views)::int AS views, sum(r.uniques)::int AS uniques
    FROM (${rows}) r
    JOIN paste p ON p.id = r.paste_id
    LEFT JOIN LATERAL (
      SELECT language FROM paste_file WHERE paste_id = p.id ORDER BY position, id LIMIT 1
    ) f ON true
    GROUP BY p.id, f.language
    HAVING sum(r.views) > 0
    ORDER BY sum(r.views) DESC, p.slug
    LIMIT ${TOP_PASTES}`)
  return found.map((row) => ({
    slug: row.slug,
    title: row.title,
    language: row.language,
    views: row.views,
    unique: row.uniques,
  }))
}

export async function languages(rows: SQL) {
  const found = await getDb().execute<{ language: string; views: number }>(sql`
    SELECT coalesce(f.language, 'text') AS language, sum(r.views)::int AS views
    FROM (${rows}) r
    LEFT JOIN LATERAL (
      SELECT language FROM paste_file WHERE paste_id = r.paste_id ORDER BY position, id LIMIT 1
    ) f ON true
    GROUP BY 1
    HAVING sum(r.views) > 0
    ORDER BY 2 DESC, 1
    LIMIT ${LANGUAGES}`)
  return found.map((row) => ({ language: row.language, views: row.views }))
}

export async function breakdown(rows: SQL) {
  return getDb().execute<BreakdownRow>(sql`
    SELECT dimension::text AS dimension, key, hits, keys, total FROM (
      SELECT dimension, key, hits,
        row_number() OVER (PARTITION BY dimension ORDER BY hits DESC, key) AS rank,
        (count(*) OVER (PARTITION BY dimension))::int AS keys,
        (sum(hits) OVER (PARTITION BY dimension))::int AS total
      FROM (
        SELECT dimension, key, sum(hits)::int AS hits FROM (${rows}) b GROUP BY dimension, key
      ) grouped
    ) ranked
    WHERE rank <= ${Math.max(REFERRERS, COUNTRIES)}
    ORDER BY dimension, hits DESC, key`)
}

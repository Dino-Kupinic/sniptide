import "server-only"

import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable } from "@workspace/db/schema"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { getSession } from "@/lib/auth"
import { getDb } from "@/lib/db"
import type { Locale } from "@/lib/i18n/config"
import { coreTranslator } from "@/lib/i18n/core"
import { DAY, HOUR } from "@/lib/time"
import {
  type AnalyticsQuery,
  type AnalyticsReport,
  type AnalyticsSeries,
  type CountryRow,
  type DeviceRow,
  type Kpi,
  METRICS,
  POINT_COUNT,
  type Referrer,
  type SeriesPoint,
} from "./analytics"
import {
  type BreakdownRow,
  breakdown,
  COUNTRIES,
  dailySeries,
  firstUnrolledDay,
  hourlyRows,
  hourlySeries,
  languages,
  REFERRERS,
  resolveScope,
  type Series,
  type SeriesRow,
  topPastes,
} from "./analytics-queries"
import { dayBreakdown, dayStats, eventBreakdown, eventStats } from "./stats-sql"

const OPTIONS = 25

const DEVICE_LABELS: Record<DeviceRow["id"], string> = {
  desktop: "Desktop",
  mobile: "Mobile",
  cli: "CLI and API",
}

const METRIC_KEYS = {
  views: "metricViews",
  unique: "metricUnique",
  copies: "metricCopies",
  raw: "metricRaw",
} as const

const DEVICE_KEYS = {
  desktop: "deviceDesktop",
  mobile: "deviceMobile",
  cli: "deviceCli",
} as const

function percentChange(current: number, previous: number) {
  if (previous === 0) return null
  return Math.round(((current - previous) / previous) * 1000) / 10
}

function referrersOf(rows: BreakdownRow[], locale: Locale): Referrer[] {
  const t = coreTranslator(locale)
  const found = rows.filter((row) => row.dimension === "referrer")
  const shown = found
    .slice(0, REFERRERS)
    .map(
      (row): Referrer =>
        row.key === ""
          ? { id: "direct", label: t("direct"), domain: null, kind: "direct", views: row.hits }
          : { id: row.key, label: row.key, domain: row.key, kind: "site", views: row.hits },
    )
  const keys = found[0]?.keys ?? 0
  const total = found[0]?.total ?? 0
  if (keys > shown.length) {
    const views = total - shown.reduce((sum, row) => sum + row.views, 0)
    shown.push({
      id: "other",
      label: t("otherSources", { count: keys - shown.length }),
      domain: null,
      kind: "other",
      views,
    })
  }
  return shown
}

function countriesOf(rows: BreakdownRow[], locale: Locale): CountryRow[] {
  const regionNames = new Intl.DisplayNames([locale], { type: "region" })
  return rows
    .filter((row) => row.dimension === "country")
    .slice(0, COUNTRIES)
    .map((row) => ({
      code: row.key.toLowerCase(),
      name: regionNames.of(row.key) ?? row.key,
      views: row.hits,
    }))
}

function devicesOf(rows: BreakdownRow[]): DeviceRow[] {
  const hits = new Map(rows.filter((row) => row.dimension === "device").map((r) => [r.key, r.hits]))
  return (Object.keys(DEVICE_LABELS) as DeviceRow["id"][]).map((id) => ({
    id,
    label: DEVICE_LABELS[id],
    views: hits.get(id) ?? 0,
  }))
}

function point(
  time: number,
  hourly: boolean,
  row: SeriesRow | undefined,
  dayFormat: Intl.DateTimeFormat | null,
): SeriesPoint {
  const iso = new Date(time).toISOString()
  return {
    date: hourly ? `${iso.slice(0, 13).replace("T", " ")}:00` : iso.slice(0, 10),
    label: dayFormat ? dayFormat.format(time) : `${iso.slice(11, 13)}:00`,
    values: {
      views: row?.views ?? 0,
      unique: row?.uniques ?? 0,
      copies: row?.copies ?? 0,
      raw: row?.raw ?? 0,
    },
  }
}

function windowOf({ range }: AnalyticsQuery, now: number) {
  const hourly = range === "24h"
  const count = POINT_COUNT[range]
  const step = hourly ? HOUR : DAY
  const last = Math.floor(now / step)
  const first = last - count + 1
  return { hourly, count, step, last, first, previous: first - count }
}

function pointsOf(
  rows: Map<number, SeriesRow>,
  { hourly, count, step, first }: ReturnType<typeof windowOf>,
  locale: Locale,
) {
  const dayFormat = hourly
    ? null
    : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" })
  return Array.from({ length: count }, (_, index) =>
    point((first + index) * step, hourly, rows.get(first + index), dayFormat),
  )
}

function buildKpis(series: Series, locale: Locale): Kpi[] {
  const t = coreTranslator(locale)
  return METRICS.map((metric) => ({
    id: metric.id,
    label: t(METRIC_KEYS[metric.id]),
    value: series.total[metric.id],
    delta: percentChange(series.total[metric.id], series.before[metric.id]),
  }))
}

function resolvePasteOptions(
  options: Array<{ slug: string; title: string }>,
  initialScope: AnalyticsReport["scope"],
  currentScope: AnalyticsReport["scope"],
) {
  const filtered =
    initialScope?.type === "paste" && currentScope?.type !== "paste"
      ? options.filter((option) => option.slug !== initialScope.slug)
      : options
  if (
    currentScope?.type === "paste" &&
    !filtered.some((option) => option.slug === currentScope.slug)
  ) {
    return [...filtered, { slug: currentScope.slug, title: currentScope.title }]
  }
  return filtered
}

export async function getAnalyticsSeries(
  query: AnalyticsQuery,
  now = Date.now(),
  locale: Locale = "en",
): Promise<AnalyticsSeries> {
  const viewer = (await getSession())?.user.id ?? null
  const window = windowOf(query, now)
  const { hourly, first, last } = window
  const [{ scope, ids }, rawFrom] = await Promise.all([
    resolveScope(viewer, query),
    hourly ? 0 : firstUnrolledDay(),
  ])
  const rows = hourly
    ? new Map(
        (await hourlyRows(first * HOUR, (last + 1) * HOUR, ids)).map((row) => [row.slot, row]),
      )
    : (await dailySeries(dayStats(first, last, rawFrom, ids), first)).rows
  return {
    range: query.range,
    scope: scope?.type === "paste" ? (await resolveScope(viewer, query)).scope : scope,
    points: pointsOf(rows, window, locale),
  }
}

export async function getAnalyticsReport(
  query: AnalyticsQuery,
  now = Date.now(),
  locale: Locale = "en",
): Promise<AnalyticsReport> {
  const t = coreTranslator(locale)
  const db = getDb()
  const viewer = (await getSession())?.user.id ?? null
  const window = windowOf(query, now)
  const { hourly, last, first, previous } = window
  const [{ scope, ids }, rawFrom] = await Promise.all([
    resolveScope(viewer, query),
    hourly ? 0 : firstUnrolledDay(),
  ])
  const current = hourly
    ? {
        stats: eventStats(first * HOUR, (last + 1) * HOUR, ids),
        breakdown: eventBreakdown(first * HOUR, (last + 1) * HOUR, ids),
      }
    : {
        stats: dayStats(first, last, rawFrom, ids),
        breakdown: dayBreakdown(first, last, rawFrom, ids),
      }
  const [series, tops, byLanguage, hits, [counted], options] = await Promise.all([
    hourly
      ? hourlySeries(previous * HOUR, first * HOUR, (last + 1) * HOUR, ids)
      : dailySeries(dayStats(previous, last, rawFrom, ids), first),
    topPastes(current.stats),
    languages(current.stats),
    breakdown(current.breakdown),
    db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM (${ids}) s`),
    viewer
      ? db
          .select({ slug: pasteTable.slug, title: pasteTable.title })
          .from(pasteTable)
          .where(and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNull(pasteTable.deletedAt)))
          .orderBy(desc(pasteTable.views), desc(pasteTable.updatedAt), pasteTable.id)
          .limit(OPTIONS)
      : [],
  ])
  const points = pointsOf(series.rows, window, locale)
  const currentScope = scope?.type === "paste" ? (await resolveScope(viewer, query)).scope : scope
  return {
    range: query.range,
    pasteCount: counted?.n ?? 0,
    scope: currentScope,
    pasteOptions: resolvePasteOptions(options, scope, currentScope),
    rangeLabel: `${points[0]?.label ?? ""} – ${points.at(-1)?.label ?? ""}`,
    kpis: buildKpis(series, locale),
    points,
    topPastes: tops,
    referrers: referrersOf(hits, locale),
    countries: countriesOf(hits, locale),
    devices: devicesOf(hits).map((row) => ({ ...row, label: t(DEVICE_KEYS[row.id]) })),
    languages: byLanguage,
  }
}

const ANALYTICS_RANGES = ["24h", "7d", "30d", "90d"] as const
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number]
export const DEFAULT_RANGE: AnalyticsRange = "30d"

export const METRICS = [
  { id: "views", label: "Views" },
  { id: "unique", label: "Unique visitors" },
  { id: "copies", label: "Code copies" },
  { id: "raw", label: "Raw & API hits" },
] as const
export type MetricId = (typeof METRICS)[number]["id"]

export interface AnalyticsQuery {
  range: AnalyticsRange

  paste?: string

  collection?: string
}

export interface Kpi {
  id: MetricId
  label: string
  value: number

  delta: number | null
}

export interface SeriesPoint {
  date: string

  label: string
  values: Record<MetricId, number>
}

export interface TopPaste {
  slug: string
  title: string
  language: string
  views: number
  unique: number
}

export interface Referrer {
  id: string
  label: string

  domain: string | null
  kind: "direct" | "site" | "other"
  views: number
}

export interface CountryRow {
  code: string
  name: string
  views: number
}

export interface DeviceRow {
  id: "desktop" | "mobile" | "cli"
  label: string
  views: number
}

export interface LanguageRow {
  language: string
  views: number
}

export interface AnalyticsReport {
  range: AnalyticsRange

  pasteCount: number

  scope: { type: "paste" | "collection"; slug: string; title: string } | null
  pasteOptions: { slug: string; title: string }[]

  rangeLabel: string
  kpis: Kpi[]
  points: SeriesPoint[]
  topPastes: TopPaste[]
  referrers: Referrer[]
  countries: CountryRow[]
  devices: DeviceRow[]
  languages: LanguageRow[]
}

export type AnalyticsSeries = Pick<AnalyticsReport, "range" | "scope" | "points">

export function parseRange(value: string | undefined): AnalyticsRange {
  return ANALYTICS_RANGES.find((range) => range === value) ?? DEFAULT_RANGE
}

export const POINT_COUNT: Record<AnalyticsRange, number> = {
  "24h": 24,
  "7d": 7,
  "30d": 30,
  "90d": 90,
}

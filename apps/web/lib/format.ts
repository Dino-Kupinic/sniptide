// Display helpers for paste metadata. Relative times can be computed once per server render
// and handed to client components as strings.

import { editorLineCount } from "@/lib/highlight/editor-limits"
import type { Locale } from "@/lib/i18n/config"
import { DAY, HOUR, MINUTE } from "@/lib/time"

const expiredLabels: Record<Locale, string> = {
  en: "expired",
  de: "abgelaufen",
  es: "caducado",
  zh: "已过期",
  ja: "期限切れ",
}

const numberFormats = new Map<string, Intl.NumberFormat>()
const oneDecimalFormats = new Map<string, Intl.NumberFormat>()
const relativeAutoFormats = new Map<string, Intl.RelativeTimeFormat>()
const relativeAlwaysFormats = new Map<string, Intl.RelativeTimeFormat>()
const shortDateFormats = new Map<string, Intl.DateTimeFormat>()
const monthYearFormats = new Map<string, Intl.DateTimeFormat>()
const dateTimeFormats = new Map<string, Intl.DateTimeFormat>()

function cached<V>(map: Map<string, V>, key: string, create: () => V): V {
  let value = map.get(key)
  if (!value) {
    if (map.size >= 64) map.clear()
    value = create()
    map.set(key, value)
  }
  return value
}

export function formatNumber(value: number, locale: string = "en") {
  return cached(numberFormats, locale, () => new Intl.NumberFormat(locale)).format(value)
}

function plural(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}

// "2 min ago", "1 hour ago", "Yesterday", "3 days ago", "1 week ago", then a date.
export function timeAgo(time: number, now = Date.now(), locale: string = "en") {
  if (locale !== "en") {
    const elapsed = Math.max(0, now - time)
    const relative = cached(
      relativeAutoFormats,
      locale,
      () => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }),
    )
    if (elapsed < MINUTE) return relative.format(0, "second")
    if (elapsed < HOUR) return relative.format(-Math.floor(elapsed / MINUTE), "minute")
    if (elapsed < DAY) return relative.format(-Math.floor(elapsed / HOUR), "hour")
    if (elapsed < 7 * DAY) return relative.format(-Math.floor(elapsed / DAY), "day")
    if (elapsed < 14 * DAY) return relative.format(-1, "week")
    return formatDate(time, locale)
  }
  const elapsed = Math.max(0, now - time)
  if (elapsed < MINUTE) return "just now"
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`
  if (elapsed < DAY) return `${plural(Math.floor(elapsed / HOUR), "hour")} ago`
  if (elapsed < 2 * DAY) return "Yesterday"
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} days ago`
  if (elapsed < 14 * DAY) return "1 week ago"
  return formatDate(time)
}

// "in 14 hours", "in 6 days", "in 2 months". Callers handle `null` (never) themselves.
export function timeUntil(time: number, now = Date.now(), locale: Locale = "en") {
  if (locale !== "en") {
    const remaining = time - now
    if (remaining <= 0) return expiredLabels[locale]
    const relative = cached(
      relativeAlwaysFormats,
      locale,
      () => new Intl.RelativeTimeFormat(locale, { numeric: "always" }),
    )
    if (remaining < HOUR)
      return relative.format(Math.max(1, Math.round(remaining / MINUTE)), "minute")
    if (remaining < DAY) return relative.format(Math.round(remaining / HOUR), "hour")
    if (remaining < 45 * DAY) return relative.format(Math.round(remaining / DAY), "day")
    return relative.format(Math.round(remaining / (30 * DAY)), "month")
  }
  const remaining = time - now
  if (remaining <= 0) return "expired"
  if (remaining < HOUR) return `in ${plural(Math.max(1, Math.round(remaining / MINUTE)), "minute")}`
  if (remaining < DAY) return `in ${plural(Math.round(remaining / HOUR), "hour")}`
  if (remaining < 45 * DAY) return `in ${plural(Math.round(remaining / DAY), "day")}`
  return `in ${plural(Math.round(remaining / (30 * DAY)), "month")}`
}

export function formatDate(time: number, locale: string = "en") {
  return cached(
    shortDateFormats,
    locale,
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
  ).format(time)
}

// "November 2026", for when an account joined.
export function formatMonthYear(time: number, locale: string = "en") {
  return cached(
    monthYearFormats,
    locale,
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }),
  ).format(time)
}

export function formatDateTime(
  time: number,
  locale: string = "en",
  options: Pick<Intl.DateTimeFormatOptions, "timeZone" | "timeZoneName"> = {},
) {
  const tz = options.timeZone ?? "UTC"
  const tzn = options.timeZoneName ?? ""
  const key = `${locale}|${tz}|${tzn}`
  return cached(
    dateTimeFormats,
    key,
    () =>
      new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: "UTC",
        ...options,
      }),
  ).format(time)
}

export function formatBytes(bytes: number, locale: string = "en") {
  if (bytes < 1024) return `${formatNumber(bytes, locale)} B`
  const number = cached(
    oneDecimalFormats,
    locale,
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
  )
  if (bytes < 1024 * 1024) return `${number.format(bytes / 1024)} KB`
  return `${number.format(bytes / 1024 / 1024)} MB`
}

// A size limit as people write it: "1 MB", "512 KB", "1.5 MB".
export function formatLimit(bytes: number) {
  return formatBytes(bytes).replace(".0 ", " ")
}

// Read Buffer dynamically off globalThis so client bundlers never inject a browser Buffer polyfill
// while Node/Bun servers still use native C++ Buffer.byteLength.
const nodeBuffer = (
  globalThis as typeof globalThis & {
    Buffer?: { byteLength?: (input: string, encoding: string) => number }
  }
).Buffer
const nodeByteLength = typeof nodeBuffer?.byteLength === "function" ? nodeBuffer.byteLength : null

export function byteLength(text: string) {
  if (nodeByteLength) return nodeByteLength(text, "utf8")
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

// "JD" for "Jane Doe" or "jane.doe", "JA" for "jane": first and last word, else the first two
// letters.
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" })
const WORD_SPLIT_RE = /[\s._-]+/
const SUFFIX_RE = /^(jr|sr|ii|iii|iv|v)$/i

function firstGrapheme(word: string): string {
  for (const { segment } of graphemes.segment(word)) return segment
  return ""
}

function firstTwoGraphemes(word: string): string {
  let out = ""
  let count = 0
  for (const { segment } of graphemes.segment(word)) {
    out += segment
    if (++count === 2) break
  }
  return out
}

export function initials(name: string) {
  const words = name.trim().split(WORD_SPLIT_RE).filter(Boolean)
  if (words.length > 1 && SUFFIX_RE.test(words.at(-1) ?? "")) words.pop()
  const first = words[0] ?? ""
  const last = words.length > 1 ? words.at(-1) : undefined
  const letters = last ? `${firstGrapheme(first)}${firstGrapheme(last)}` : firstTwoGraphemes(first)
  return letters.toUpperCase() || "?"
}

export function lineCount(text: string, limit = Number.POSITIVE_INFINITY) {
  const trailing = text.endsWith("\n") ? 1 : 0
  return editorLineCount(text, limit + trailing) - trailing
}

import "server-only"

import { createHash } from "node:crypto"
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib"

import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"

const TTL_MS = 5_000
const MAX_HTML_SLUGS = 256
const MAX_HTML_VARIANTS_PER_SLUG = 8
const MAX_HTML_ENTRY_BYTES = 512 * 1024
const MAX_HTML_TOTAL_BYTES = 16 * 1024 * 1024
const COMPRESS_MIN_BYTES = 256

export interface EncodedPayload {
  etag: string
  rawBuf: Buffer
  gzipBuf: Buffer | null
  brBuf: Buffer | null
}

export interface CachedHtmlEntry extends EncodedPayload {
  pasteId: string
  pasteExpiresAt: number | null
  cacheUntil: number
  headers: Record<string, string>
  notModifiedHeaders: Record<string, string>
  rawHeaders: Record<string, string>
  gzipHeaders: Record<string, string> | null
  brHeaders: Record<string, string> | null
  residentBytes: number
}

interface HtmlSlugBucket {
  variants: Map<string, CachedHtmlEntry>
  bytes: number
}

const globals = globalThis as typeof globalThis & {
  __sniptideHtmlCache?: Map<string, HtmlSlugBucket>
  __sniptideHtmlCacheBytes?: number
}

function htmlMap() {
  globals.__sniptideHtmlCache ??= new Map()
  globals.__sniptideHtmlCacheBytes ??= 0
  return globals.__sniptideHtmlCache
}

function enabled(force?: boolean) {
  return isProductionCacheEnabled(force)
}

function cacheDeadline(now: number, pasteExpiresAt: number | null, ttlMs = TTL_MS): number | null {
  const until = pasteExpiresAt === null ? now + ttlMs : Math.min(now + ttlMs, pasteExpiresAt)
  return until > now ? until : null
}

export function encodePayload(
  rawBuf: Buffer,
  prefix: "r" | "h" | "a",
  existingGzip?: Buffer | null,
): EncodedPayload {
  const digest = createHash("sha256").update(rawBuf).digest("base64url").slice(0, 16)
  const etag = `W/"${prefix}-${digest}"`
  if (rawBuf.byteLength < COMPRESS_MIN_BYTES) {
    return { etag, rawBuf, gzipBuf: null, brBuf: null }
  }
  const gzipCandidate = existingGzip ?? gzipSync(rawBuf, { level: 6 })
  const gzipBuf = gzipCandidate.byteLength < rawBuf.byteLength ? gzipCandidate : null
  const brCandidate = brotliCompressSync(rawBuf, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 5,
      [zlibConstants.BROTLI_PARAM_SIZE_HINT]: rawBuf.byteLength,
    },
  })
  const brBuf = brCandidate.byteLength < rawBuf.byteLength ? brCandidate : null
  return { etag, rawBuf, gzipBuf, brBuf }
}

function subtractBytes(amount: number) {
  globals.__sniptideHtmlCacheBytes = Math.max(0, (globals.__sniptideHtmlCacheBytes ?? 0) - amount)
}

export function removeHtmlSlug(slug: string) {
  const map = globals.__sniptideHtmlCache
  const bucket = map?.get(slug)
  if (!map || !bucket) return
  map.delete(slug)
  subtractBytes(bucket.bytes)
}

export function clearHtmlCache() {
  globals.__sniptideHtmlCache?.clear()
  globals.__sniptideHtmlCacheBytes = 0
}

function buildVaryHeader(existing: string | undefined): string {
  if (!existing) return "Accept-Encoding"
  return existing.toLowerCase().includes("accept-encoding")
    ? existing
    : `${existing}, Accept-Encoding`
}

function buildPrecomputedHeaders(headers: Record<string, string>, encoded: EncodedPayload) {
  const notModifiedHeaders: Record<string, string> = {
    ...headers,
    etag: encoded.etag,
    vary: buildVaryHeader(headers.vary),
  }
  const rawHeaders: Record<string, string> = {
    ...notModifiedHeaders,
    "content-length": String(encoded.rawBuf.byteLength),
  }
  const gzipHeaders: Record<string, string> | null = encoded.gzipBuf
    ? {
        ...notModifiedHeaders,
        "content-encoding": "gzip",
        "content-length": String(encoded.gzipBuf.byteLength),
      }
    : null
  const brHeaders: Record<string, string> | null = encoded.brBuf
    ? {
        ...notModifiedHeaders,
        "content-encoding": "br",
        "content-length": String(encoded.brBuf.byteLength),
      }
    : null
  return { notModifiedHeaders, rawHeaders, gzipHeaders, brHeaders }
}

function evictVariant(bucket: HtmlSlugBucket, key: string) {
  const existing = bucket.variants.get(key)
  if (!existing) return
  bucket.variants.delete(key)
  bucket.bytes -= existing.residentBytes
  subtractBytes(existing.residentBytes)
}

function needsHtmlEviction(map: Map<string, HtmlSlugBucket>, slug: string, incomingBytes: number) {
  if (map.size === 0) return false
  const overBytes = (globals.__sniptideHtmlCacheBytes ?? 0) + incomingBytes > MAX_HTML_TOTAL_BYTES
  const overSlugs = !map.has(slug) && map.size >= MAX_HTML_SLUGS
  return overBytes || overSlugs
}

function evictForBudget(map: Map<string, HtmlSlugBucket>, slug: string, incomingBytes: number) {
  while (needsHtmlEviction(map, slug, incomingBytes)) {
    const oldestSlug = map.keys().next().value
    if (oldestSlug === undefined) break
    if (oldestSlug !== slug) {
      removeHtmlSlug(oldestSlug)
      continue
    }
    const current = map.get(slug)
    if (!current || map.size === 1) break
    map.delete(slug)
    map.set(slug, current)
  }
}

export function getCachedHtmlResponse(
  slug: string,
  variant: string,
  options?: { now?: number; force?: boolean },
): CachedHtmlEntry | null {
  if (!enabled(options?.force)) return null
  const map = htmlMap()
  const bucket = map.get(slug)
  const entry = bucket?.variants.get(variant)
  if (!bucket || !entry) return null
  const now = options?.now ?? Date.now()
  if (now >= entry.cacheUntil) {
    evictVariant(bucket, variant)
    if (bucket.variants.size === 0) map.delete(slug)
    return null
  }
  map.delete(slug)
  map.set(slug, bucket)
  return entry
}

export function setCachedHtmlResponse(
  slug: string,
  variant: string,
  input: {
    pasteId: string
    pasteExpiresAt: number | null
    headers: Record<string, string>
    rawBuf: Buffer
    existingGzip?: Buffer | null
  },
  options?: { now?: number; ttlMs?: number; force?: boolean },
): CachedHtmlEntry | null {
  if (!enabled(options?.force)) return null
  if (input.rawBuf.byteLength > MAX_HTML_ENTRY_BYTES) return null
  const now = options?.now ?? Date.now()
  const cacheUntil = cacheDeadline(now, input.pasteExpiresAt, options?.ttlMs)
  if (cacheUntil === null) return null

  const encoded = encodePayload(input.rawBuf, "h", input.existingGzip)
  const residentBytes =
    encoded.rawBuf.byteLength +
    (encoded.gzipBuf?.byteLength ?? 0) +
    (encoded.brBuf?.byteLength ?? 0)
  if (residentBytes > MAX_HTML_TOTAL_BYTES) return null

  const map = htmlMap()
  const bucket = map.get(slug) ?? { variants: new Map(), bytes: 0 }
  evictVariant(bucket, variant)
  while (bucket.variants.size >= MAX_HTML_VARIANTS_PER_SLUG) {
    const oldestKey = bucket.variants.keys().next().value
    if (oldestKey === undefined) break
    evictVariant(bucket, oldestKey)
  }
  evictForBudget(map, slug, residentBytes)

  const entry: CachedHtmlEntry = {
    pasteId: input.pasteId,
    pasteExpiresAt: input.pasteExpiresAt,
    cacheUntil,
    headers: input.headers,
    ...buildPrecomputedHeaders(input.headers, encoded),
    residentBytes,
    ...encoded,
  }
  bucket.variants.set(variant, entry)
  bucket.bytes += residentBytes
  globals.__sniptideHtmlCacheBytes = (globals.__sniptideHtmlCacheBytes ?? 0) + residentBytes
  map.delete(slug)
  map.set(slug, bucket)
  return entry
}

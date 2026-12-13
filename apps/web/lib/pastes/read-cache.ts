import "server-only"

import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"

import { clearHtmlCache, type EncodedPayload, encodePayload, removeHtmlSlug } from "./html-cache"
import type { PasteFile, Visibility } from "./types"

export {
  type CachedHtmlEntry,
  type EncodedPayload,
  getCachedHtmlResponse,
  setCachedHtmlResponse,
} from "./html-cache"

// Short-lived in-process LRU cache for anonymous public/unlisted reads. Bounded in both entry
// count and byte size so large pastes never inflate heap usage, and invalidated immediately by
// paste mutations in the same process. The 5-second TTL also bounds staleness across replicas.
const TTL_MS = 5_000
const PREVIEW_TTL_MS = 5_000
const MAX_SLUGS = 512
const MAX_PREVIEW_SLUGS = 64
const MAX_PREVIEW_TOTAL_BYTES = 8 * 1024 * 1024
const MAX_FILES_PER_SLUG = 32
const MAX_CONTENT_BYTES = 64 * 1024

export interface CachedPreviewEntry {
  png: Uint8Array
  etag: string
  cacheUntil: number
}

export interface CachedRawEntry {
  id: string
  file: PasteFile
  pasteExpiresAt: number | null
  cacheUntil: number
  encoded?: EncodedPayload
}

export interface CachedSharedSnapshot {
  id: string
  slug: string
  ownerId: string
  title: string
  visibility: Visibility
  passwordHash: null
  burnAfterRead: false
  allowRaw: boolean
  encryptionKeyId: string | null
  updatedAt: Date
  expiresAt: Date | null
  deletedAt: null
  burnedAt: null
  views: number
  authorId: string | null
  authorName: string | null
  authorUsername: string | null
  authorDisplayUsername: string | null
  authorImage: string | null
  authorCreatedAt: Date | null
  shared: false
  files: PasteFile[]
}

interface SnapshotCacheEntry {
  value: CachedSharedSnapshot
  cacheUntil: number
}

const globals = globalThis as typeof globalThis & {
  __sniptideRawCache?: Map<string, Map<string, CachedRawEntry>>
  __sniptideSnapshotCache?: Map<string, SnapshotCacheEntry>
  __sniptidePreviewCache?: Map<string, CachedPreviewEntry>
  __sniptidePreviewCacheBytes?: number
}

function previewMap() {
  globals.__sniptidePreviewCache ??= new Map()
  globals.__sniptidePreviewCacheBytes ??= 0
  return globals.__sniptidePreviewCache
}

function removePreviewSlug(slug: string) {
  const map = globals.__sniptidePreviewCache
  const existing = map?.get(slug)
  if (!map || !existing) return
  map.delete(slug)
  globals.__sniptidePreviewCacheBytes = Math.max(
    0,
    (globals.__sniptidePreviewCacheBytes ?? 0) - existing.png.byteLength,
  )
}

function rawMap() {
  globals.__sniptideRawCache ??= new Map()
  return globals.__sniptideRawCache
}

function snapshotMap() {
  globals.__sniptideSnapshotCache ??= new Map()
  return globals.__sniptideSnapshotCache
}

function enabled(force?: boolean) {
  return isProductionCacheEnabled(force)
}

function cacheDeadline(now: number, pasteExpiresAt: number | null, ttlMs = TTL_MS): number | null {
  const until = pasteExpiresAt === null ? now + ttlMs : Math.min(now + ttlMs, pasteExpiresAt)
  return until > now ? until : null
}

function touch<K, V>(map: Map<K, V>, key: K, value: V, limit = MAX_SLUGS) {
  map.delete(key)
  map.set(key, value)
  if (map.size > limit) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

export function ensureRawEncoded(entry: CachedRawEntry): EncodedPayload {
  if (!entry.encoded) {
    entry.encoded = encodePayload(Buffer.from(entry.file.content, "utf8"), "r")
  }
  return entry.encoded
}

export function getCachedRaw(
  slug: string,
  requestedFile: string | null,
  options?: { now?: number; force?: boolean },
): CachedRawEntry | null {
  if (!enabled(options?.force)) return null
  const map = rawMap()
  const byFile = map.get(slug)
  if (!byFile) return null
  const fileKey = requestedFile ?? ""
  const entry = byFile.get(fileKey)
  if (!entry) return null
  const now = options?.now ?? Date.now()
  if (now >= entry.cacheUntil) {
    byFile.delete(fileKey)
    if (byFile.size === 0) map.delete(slug)
    return null
  }
  touch(map, slug, byFile)
  return entry
}

export function setCachedRaw(
  slug: string,
  requestedFile: string | null,
  entry: { id: string; file: PasteFile; pasteExpiresAt: number | null },
  options?: { now?: number; ttlMs?: number; force?: boolean },
) {
  if (!enabled(options?.force)) return
  // Ignore fallback hits for nonexistent ?file= names so arbitrary query strings cannot
  // accumulate keys under a single slug.
  if (requestedFile !== null && requestedFile !== entry.file.name) return
  if (Buffer.byteLength(entry.file.content, "utf8") > MAX_CONTENT_BYTES) return
  const now = options?.now ?? Date.now()
  const cacheUntil = cacheDeadline(now, entry.pasteExpiresAt, options?.ttlMs)
  if (cacheUntil === null) return
  const map = rawMap()
  const byFile = map.get(slug) ?? new Map<string, CachedRawEntry>()
  const fileKey = requestedFile ?? ""
  byFile.delete(fileKey)
  byFile.set(fileKey, { ...entry, cacheUntil })
  if (byFile.size > MAX_FILES_PER_SLUG) {
    const oldest = byFile.keys().next().value
    if (oldest !== undefined) byFile.delete(oldest)
  }
  touch(map, slug, byFile)
}

export function getCachedSharedSnapshot(
  slug: string,
  options?: { now?: number; force?: boolean },
): CachedSharedSnapshot | null {
  if (!enabled(options?.force)) return null
  const map = snapshotMap()
  const entry = map.get(slug)
  if (!entry) return null
  const now = options?.now ?? Date.now()
  if (now >= entry.cacheUntil) {
    map.delete(slug)
    return null
  }
  touch(map, slug, entry)
  return entry.value
}

export function setCachedSharedSnapshot(
  slug: string,
  value: CachedSharedSnapshot,
  options?: { now?: number; ttlMs?: number; force?: boolean },
) {
  if (!enabled(options?.force)) return
  let bytes = 0
  for (const file of value.files) {
    bytes += Buffer.byteLength(file.content, "utf8")
    if (bytes > MAX_CONTENT_BYTES) return
  }
  const now = options?.now ?? Date.now()
  const pasteExpiresAt = value.expiresAt ? value.expiresAt.getTime() : null
  const cacheUntil = cacheDeadline(now, pasteExpiresAt, options?.ttlMs)
  if (cacheUntil === null) return
  touch(snapshotMap(), slug, { value, cacheUntil })
}

export function getCachedPreview(
  slug: string,
  options?: { now?: number; force?: boolean },
): CachedPreviewEntry | null {
  if (!enabled(options?.force)) return null
  const map = previewMap()
  const entry = map.get(slug)
  if (!entry) return null
  if ((options?.now ?? Date.now()) >= entry.cacheUntil) {
    removePreviewSlug(slug)
    return null
  }
  map.delete(slug)
  map.set(slug, entry)
  return entry
}

export function setCachedPreview(
  slug: string,
  png: Uint8Array,
  etag: string,
  options?: { now?: number; ttlMs?: number; force?: boolean },
) {
  if (!enabled(options?.force) || png.byteLength > MAX_PREVIEW_TOTAL_BYTES) return
  const map = previewMap()
  removePreviewSlug(slug)
  while (
    map.size > 0 &&
    ((globals.__sniptidePreviewCacheBytes ?? 0) + png.byteLength > MAX_PREVIEW_TOTAL_BYTES ||
      map.size >= MAX_PREVIEW_SLUGS)
  ) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    removePreviewSlug(oldest)
  }
  const now = options?.now ?? Date.now()
  map.set(slug, { png, etag, cacheUntil: now + (options?.ttlMs ?? PREVIEW_TTL_MS) })
  globals.__sniptidePreviewCacheBytes = (globals.__sniptidePreviewCacheBytes ?? 0) + png.byteLength
}

export function invalidatePasteReadCache(slugs: Iterable<string>) {
  const raw = globals.__sniptideRawCache
  const snap = globals.__sniptideSnapshotCache
  for (const slug of slugs) {
    if (!slug) continue
    raw?.delete(slug)
    snap?.delete(slug)
    removePreviewSlug(slug)
    removeHtmlSlug(slug)
  }
}

export function clearPasteReadCache() {
  globals.__sniptideRawCache?.clear()
  globals.__sniptideSnapshotCache?.clear()
  globals.__sniptidePreviewCache?.clear()
  globals.__sniptidePreviewCacheBytes = 0
  clearHtmlCache()
}

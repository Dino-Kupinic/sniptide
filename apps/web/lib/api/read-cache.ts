import "server-only"

import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"
import { type EncodedPayload, encodePayload } from "@/lib/pastes/html-cache"

const API_TTL_MS = 5_000
const MAX_API_OWNERS = 256
const MAX_API_ENTRIES_PER_OWNER = 64
const MAX_API_ENTRY_BYTES = 512 * 1024
const MAX_API_TOTAL_BYTES = 16 * 1024 * 1024

export interface CachedApiEntry extends EncodedPayload {
  ownerId: string
  readPasteIds: string[]
  cacheUntil: number
  residentBytes: number
}

interface OwnerApiBucket {
  entries: Map<string, CachedApiEntry>
  bytes: number
}

const globals = globalThis as typeof globalThis & {
  __sniptideApiReadCache?: Map<string, OwnerApiBucket>
  __sniptideApiReadCacheBytes?: number
}

function apiCache() {
  globals.__sniptideApiReadCache ??= new Map()
  globals.__sniptideApiReadCacheBytes ??= 0
  return globals.__sniptideApiReadCache
}

function enabled(force?: boolean) {
  return isProductionCacheEnabled(force)
}

function subtractBytes(amount: number) {
  globals.__sniptideApiReadCacheBytes = Math.max(
    0,
    (globals.__sniptideApiReadCacheBytes ?? 0) - amount,
  )
}

function evictEntry(bucket: OwnerApiBucket, key: string) {
  const existing = bucket.entries.get(key)
  if (!existing) return
  bucket.entries.delete(key)
  bucket.bytes -= existing.residentBytes
  subtractBytes(existing.residentBytes)
}

export function invalidateOwnerApiCache(ownerId: string) {
  const map = globals.__sniptideApiReadCache
  const bucket = map?.get(ownerId)
  if (!map || !bucket) return
  map.delete(ownerId)
  subtractBytes(bucket.bytes)
}

export function clearOwnerApiCache() {
  globals.__sniptideApiReadCache?.clear()
  globals.__sniptideApiReadCacheBytes = 0
}

function needsEviction(map: Map<string, OwnerApiBucket>, ownerId: string, incomingBytes: number) {
  if (map.size === 0) return false
  const overBytes = (globals.__sniptideApiReadCacheBytes ?? 0) + incomingBytes > MAX_API_TOTAL_BYTES
  const overOwners = !map.has(ownerId) && map.size >= MAX_API_OWNERS
  return overBytes || overOwners
}

function evictForBudget(map: Map<string, OwnerApiBucket>, ownerId: string, incomingBytes: number) {
  while (needsEviction(map, ownerId, incomingBytes)) {
    const oldestOwner = map.keys().next().value
    if (oldestOwner === undefined) break
    if (oldestOwner !== ownerId) {
      invalidateOwnerApiCache(oldestOwner)
      continue
    }
    const current = map.get(ownerId)
    if (!current || map.size === 1) break
    map.delete(ownerId)
    map.set(ownerId, current)
  }
}

export function getCachedApiResponse(
  ownerId: string,
  cacheKey: string,
  options?: { now?: number; force?: boolean },
): CachedApiEntry | null {
  if (!enabled(options?.force)) return null
  const map = apiCache()
  const bucket = map.get(ownerId)
  const entry = bucket?.entries.get(cacheKey)
  if (!bucket || !entry) return null
  const now = options?.now ?? Date.now()
  if (now >= entry.cacheUntil) {
    evictEntry(bucket, cacheKey)
    if (bucket.entries.size === 0) map.delete(ownerId)
    return null
  }
  map.delete(ownerId)
  map.set(ownerId, bucket)
  return entry
}

function trimOwnerBucket(bucket: OwnerApiBucket) {
  while (bucket.entries.size >= MAX_API_ENTRIES_PER_OWNER) {
    const oldestKey = bucket.entries.keys().next().value
    if (oldestKey === undefined) break
    evictEntry(bucket, oldestKey)
  }
}

export function setCachedApiResponse(
  ownerId: string,
  cacheKey: string,
  input: {
    rawBuf: Buffer
    existingGzip?: Buffer | null
    earliestExpiresAt: number | null
    readPasteIds: string[]
  },
  options?: { now?: number; ttlMs?: number; force?: boolean },
): CachedApiEntry | null {
  if (!enabled(options?.force) || input.rawBuf.byteLength > MAX_API_ENTRY_BYTES) return null
  const now = options?.now ?? Date.now()
  const ttl = options?.ttlMs ?? API_TTL_MS
  const cacheUntil =
    input.earliestExpiresAt === null ? now + ttl : Math.min(now + ttl, input.earliestExpiresAt)
  if (cacheUntil <= now) return null

  const encoded = encodePayload(input.rawBuf, "a", input.existingGzip)
  const residentBytes =
    encoded.rawBuf.byteLength +
    (encoded.gzipBuf?.byteLength ?? 0) +
    (encoded.brBuf?.byteLength ?? 0)
  if (residentBytes > MAX_API_TOTAL_BYTES) return null

  const map = apiCache()
  const bucket = map.get(ownerId) ?? { entries: new Map(), bytes: 0 }
  evictEntry(bucket, cacheKey)
  trimOwnerBucket(bucket)
  evictForBudget(map, ownerId, residentBytes)

  const entry: CachedApiEntry = {
    ownerId,
    readPasteIds: input.readPasteIds,
    cacheUntil,
    residentBytes,
    ...encoded,
  }
  bucket.entries.set(cacheKey, entry)
  bucket.bytes += residentBytes
  globals.__sniptideApiReadCacheBytes = (globals.__sniptideApiReadCacheBytes ?? 0) + residentBytes
  map.delete(ownerId)
  map.set(ownerId, bucket)
  return entry
}

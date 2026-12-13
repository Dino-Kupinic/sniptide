import "server-only"

import { AsyncLocalStorage } from "node:async_hooks"

interface ShareCacheMeta {
  slug: string
  pasteId: string
  pasteExpiresAt: number | null
  locale: string
  edgeCached: boolean
}

export interface ShareCaptureSlot {
  meta: ShareCacheMeta | null
}

interface ApiCacheMeta {
  ownerId: string
  earliestExpiresAt: number | null
  readPasteIds: string[]
}

export interface ApiCaptureSlot {
  meta: ApiCacheMeta | null
}

const globals = globalThis as typeof globalThis & {
  __sniptideShareCapture?: AsyncLocalStorage<ShareCaptureSlot>
  __sniptideApiCapture?: AsyncLocalStorage<ApiCaptureSlot>
  __sniptideForceProdCaches?: boolean
}

export function isProductionCacheEnabled(force?: boolean): boolean {
  return Boolean(force || globals.__sniptideForceProdCaches || process.env.NODE_ENV !== "test")
}

export function setProductionCachesForTest(enabled: boolean) {
  globals.__sniptideForceProdCaches = enabled
}

export function shareCaptureStorage() {
  globals.__sniptideShareCapture ??= new AsyncLocalStorage<ShareCaptureSlot>()
  return globals.__sniptideShareCapture
}

export function apiCaptureStorage() {
  globals.__sniptideApiCapture ??= new AsyncLocalStorage<ApiCaptureSlot>()
  return globals.__sniptideApiCapture
}

// Called by app/[slug]/page.tsx and app/[slug]/embed/page.tsx after verifying the paste is
// anonymous, public/unlisted, non-burn, non-password, non-encrypted, and syntax-highlighted.
export function markShareResponseCacheable(meta: ShareCacheMeta) {
  const slot = shareCaptureStorage().getStore()
  if (slot) slot.meta = meta
}

// Called by /api/v1 GET handlers after authorizing and producing a clean 200 payload.
export function markApiResponseCacheable(meta: ApiCacheMeta) {
  const slot = apiCaptureStorage().getStore()
  if (slot) slot.meta = meta
}

export function earliestExpiry(values: Array<string | null | undefined>): number | null {
  let earliest: number | null = null
  for (const iso of values) {
    if (!iso) continue
    const ms = Date.parse(iso)
    if (!Number.isFinite(ms)) continue
    if (earliest === null || ms < earliest) earliest = ms
  }
  return earliest
}

export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false
  const trimmed = ifNoneMatch.trim()
  if (trimmed === "*") return true
  const stripWeak = (v: string) => (v.startsWith("W/") ? v.slice(2) : v)
  const target = stripWeak(etag)
  for (const token of trimmed.split(",")) {
    if (stripWeak(token.trim()) === target) return true
  }
  return false
}

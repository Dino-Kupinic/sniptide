import "server-only"

import { paste } from "@workspace/db/schema"
import { and, eq, isNull } from "drizzle-orm"

import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import { edgeCachedUrls } from "@/lib/edge-cache"
import { invalidatePasteReadCache } from "@/lib/pastes/read-cache"

// Cloudflare takes up to 100 URLs in one purge, and its Free plan allows a few purge requests a
// minute for the whole account, so writes queue their URLs here and one request goes out per
// interval. The first purge waits a second, which also lets the write's transaction commit
// before the cache is cleared, so a read in between can't cache the old state again.
const URLS_PER_PURGE = 100
const FIRST_DELAY = 1_000
const INTERVAL = 12_000

type Purge = { zoneId: string; token: string }

const queue = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let lastSent = 0
let warnedUnconfigured = false

// Removes cached copies of these pastes' public views from the in-process read cache immediately
// and queues a CDN purge when edge caching is enabled (lib/edge-cache.ts). Best effort: a failed
// CDN purge is logged, and the cached copy expires after EDGE_CACHE_TTL anyway.
export function purgeEdgeCache(slugs: Iterable<string>) {
  const unique = [...new Set(slugs)].filter(Boolean)
  if (unique.length === 0) return
  invalidatePasteReadCache(unique)
  // Most writes call this inside their transaction, so a read in this process could cache the
  // old state again before the commit. Clearing once more after the commit closes that gap.
  setTimeout(() => invalidatePasteReadCache(unique), FIRST_DELAY).unref?.()
  const { edgeCache, shareUrl, appUrl } = getConfig()
  const purge = edgeCache.purge
  if (!edgeCache.ttl) return
  if (!purge) {
    // A CDN keeps serving the old copy until EDGE_CACHE_TTL runs out. Say so once per process,
    // because the setting looks complete without the Cloudflare credentials.
    if (!warnedUnconfigured) {
      warnedUnconfigured = true
      console.warn(
        "[edge-cache] EDGE_CACHE_TTL is set without CLOUDFLARE_ZONE_ID and CLOUDFLARE_API_TOKEN, so changed pastes stay cached until the TTL runs out",
      )
    }
    return
  }
  const origins = [shareUrl, appUrl].flatMap((url) => (url ? [new URL(url).origin] : []))
  for (const slug of unique) {
    for (const url of edgeCachedUrls(slug, origins)) queue.add(url)
  }
  if (queue.size === 0 || timer) return
  const wait = Math.max(FIRST_DELAY, lastSent + INTERVAL - Date.now())
  timer = setTimeout(() => void flush(purge), wait)
  timer.unref?.()
}

// Deleting an account deletes its pastes through the database's cascade, which no paste write
// sees, so the account deletion clears their cached views here, just before it runs. The CDN
// purge waits a second, which lets the deletion commit first. Trashed pastes were purged when
// they went to the trash.
export async function purgeAccountPastes(ownerId: string) {
  const rows = await getDb()
    .select({ slug: paste.slug })
    .from(paste)
    .where(and(eq(paste.ownerId, ownerId), isNull(paste.deletedAt)))
  purgeEdgeCache(rows.map((row) => row.slug))
}

async function flush(purge: Purge) {
  const files = [...queue].slice(0, URLS_PER_PURGE)
  for (const file of files) queue.delete(file)
  lastSent = Date.now()
  try {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(purge.zoneId)}/purge_cache`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${purge.token}`, "content-type": "application/json" },
        body: JSON.stringify({ files }),
        signal: AbortSignal.timeout(10_000),
      },
    )
    if (!response.ok) console.warn(`[edge-cache] purge failed with status ${response.status}`)
  } catch (error) {
    console.warn("[edge-cache] purge failed", error)
  }
  timer = undefined
  if (queue.size > 0) {
    timer = setTimeout(() => void flush(purge), INTERVAL)
    timer.unref?.()
  }
}

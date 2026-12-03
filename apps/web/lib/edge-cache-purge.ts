import "server-only"

import { getConfig } from "@/lib/config"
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

// Removes cached copies of these pastes' public views from the in-process read cache immediately
// and queues a CDN purge when edge caching is enabled (lib/edge-cache.ts). Best effort: a failed
// CDN purge is logged, and the cached copy expires after EDGE_CACHE_TTL anyway.
export function purgeEdgeCache(slugs: Iterable<string>) {
  const unique = [...new Set(slugs)].filter(Boolean)
  if (unique.length === 0) return
  invalidatePasteReadCache(unique)
  const { edgeCache, shareUrl, appUrl } = getConfig()
  const purge = edgeCache.purge
  if (!edgeCache.ttl || !purge) return
  const origins = [shareUrl, appUrl].flatMap((url) => (url ? [new URL(url).origin] : []))
  for (const slug of unique) {
    for (const url of edgeCachedUrls(slug, origins)) queue.add(url)
  }
  if (queue.size === 0 || timer) return
  const wait = Math.max(FIRST_DELAY, lastSent + INTERVAL - Date.now())
  timer = setTimeout(() => void flush(purge), wait)
  timer.unref?.()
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

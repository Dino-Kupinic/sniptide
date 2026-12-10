import { defaultLocale, localeCookie, resolveLocale } from "@/lib/i18n/config"

// Edge caching for the public views of a paste (its share page, embed, preview image and raw file)
// and the anonymous guest /new editor. With EDGE_CACHE_TTL set, the proxy marks share pages,
// embeds and anonymous English GET/HEAD /new cacheable for a CDN in front of the app, and the
// preview and raw routes mark their own verified public 200 responses (Cloudflare reads
// `Cloudflare-CDN-Cache-Control`, and browsers still get `private, no-store`). Only requests that
// every anonymous visitor would get the same answer to are marked: no session, no unlock cookie,
// no language choice other than the default, no query string and no router request. What such a
// visitor sees depends only on the paste (or static guest editor config), so a cached copy never
// shows one person's view to another. The CDN still needs a cache rule that admits the same
// requests, because it can't see why the origin marked a response (docs: Edge caching).
//
// The share page counts a cached visit with a beacon (EDGE_CACHE_HEADER tells it to), and writes
// purge the paste's addresses (lib/edge-cache-purge.ts), so the TTL only bounds staleness when a
// purge is missed. Edge-cached raw hits bypass origin raw-event counting; non-public, signed-in,
// query-string and rate-limited raw responses stay uncached.

// Set by the proxy on requests it marked, and removed from every other request.
export const EDGE_CACHE_HEADER = "x-sniptide-edge-cache"

export const CDN_CACHE_HEADER = "Cloudflare-CDN-Cache-Control"

// Marks a response this app let a CDN keep. Cloudflare doesn't pass CDN_CACHE_HEADER on, so the
// cache response rule matches this one to keep everything else, such as the marketing site's
// pages and error responses, out of the cache (docs: Edge caching).
export const EDGE_MARK_HEADER = "x-sniptide-edge"

// Next.js hides its router headers and the _rsc parameter from the proxy, so the CDN's cache rule
// has to exclude router requests itself (docs: Edge caching). The check stays for callers that
// see the real request.
const ROUTER_HEADERS = [
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-state-tree",
  "next-router-segment-prefetch",
]

// A link, custom or not, optionally followed by the embed view. The app's own pages are filtered
// by the proxy before this runs. The preview image marks its own responses (cdnCacheHeaders),
// because a header the proxy sets can't be taken back by a route that answers 429.
const PUBLIC_VIEW =
  /^\/(?:[A-Za-z0-9_-]+|(?:@|%40)[a-z0-9_-]{3,30}\/[A-Za-z0-9_-]{1,40})(?:\/embed)?\/?$/i

// Single-segment pages of the app that aren't links and don't change with a paste.
const NOT_LINKS = new Set(["/copyright"])

// Seconds a CDN may keep a public view, or 0 when edge caching is off. Read from the
// environment here because the proxy runs before the app's config is loaded.
export function edgeCacheTtl(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.EDGE_CACHE_TTL?.trim() || 0)
  return Number.isInteger(value) && value > 0 ? Math.min(value, 86_400) : 0
}

function cookieNames(header: string | null) {
  return (header ?? "")
    .split(";")
    .map((part) => part.split("=")[0]?.trim() ?? "")
    .filter(Boolean)
}

// Seconds a CDN may keep answering with an expired copy while it fetches a fresh one. A Cloudflare
// location runs many cache servers, and each can keep its own copy, so a visitor can land on one
// whose copy expired long ago. Serving that copy at once and refreshing it in the background keeps
// the visit fast. Writes purge every copy (lib/edge-cache-purge.ts), so this only lengthens how
// long a missed purge can show, by one visit after the TTL.
const STALE_WHILE_REVALIDATE = 86_400

// The header that lets a CDN keep a response for `ttl` seconds, or none when caching is off.
export function cdnCacheHeaders(ttl: number): Record<string, string> {
  if (ttl <= 0) return {}
  return {
    [CDN_CACHE_HEADER]: `max-age=${ttl}, stale-while-revalidate=${STALE_WHILE_REVALIDATE}`,
    [EDGE_MARK_HEADER]: "1",
  }
}

type CacheableRequest = {
  method: string
  headers: Headers
  nextUrl: { pathname: string; search: string }
}

function hasCacheableRequestShape(request: CacheableRequest, ttl: number) {
  if (ttl <= 0) return false
  if (request.method !== "GET" && request.method !== "HEAD") return false
  if (request.nextUrl.search !== "") return false
  if (ROUTER_HEADERS.some((name) => request.headers.has(name))) return false
  const cookies = cookieNames(request.headers.get("cookie"))
  if (
    cookies.some(
      (name) =>
        name.endsWith("session_token") ||
        name.startsWith("sniptide_unlock_") ||
        name === localeCookie,
    )
  )
    return false
  return resolveLocale(undefined, request.headers.get("accept-language")) === defaultLocale
}

// Whether every anonymous visitor would get the same response to this share page or embed request.
export function isEdgeCacheable(request: CacheableRequest, ttl: number) {
  if (!hasCacheableRequestShape(request, ttl)) return false
  const path = request.nextUrl.pathname
  return PUBLIC_VIEW.test(path) && !NOT_LINKS.has(path.replace(/\/$/, ""))
}

// Whether an anonymous English GET/HEAD /new request can be served from the edge (the guest editor
// has no user-specific state and carries no query string).
export function isGuestNewEdgeCacheable(request: CacheableRequest, ttl: number) {
  if (!hasCacheableRequestShape(request, ttl)) return false
  const path = request.nextUrl.pathname
  return path === "/new" || path === "/new/"
}

// The addresses a CDN may hold for a paste: its share page, embed, preview image and raw file on
// the share domain and, when the app has a domain of its own, there too. `slug` is the stored
// form, "k7Qe2x" or "@handle/name".
export function edgeCachedUrls(slug: string, origins: string[]) {
  const path = `/${slug}`
  return [...new Set(origins.filter(Boolean))].flatMap((origin) =>
    ["", "/embed", "/preview", "/raw"].map((view) => `${origin}${path}${view}`),
  )
}

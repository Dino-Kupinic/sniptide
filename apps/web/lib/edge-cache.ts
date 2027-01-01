import { defaultLocale, localeCookie, resolveLocale } from "@/lib/i18n/config"

export const EDGE_CACHE_HEADER = "x-sniptide-edge-cache"

export const CDN_CACHE_HEADER = "Cloudflare-CDN-Cache-Control"

export const EDGE_MARK_HEADER = "x-sniptide-edge"

const ROUTER_HEADERS = [
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-state-tree",
  "next-router-segment-prefetch",
]

const PUBLIC_VIEW =
  /^\/(?:[A-Za-z0-9_-]+|(?:@|%40)[a-z0-9_-]{3,30}\/[A-Za-z0-9_-]{1,40})(?:\/embed)?\/?$/i

const NOT_LINKS = new Set(["/copyright"])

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

const STALE_WHILE_REVALIDATE = 86_400

export function cdnCacheHeaders(
  ttl: number,
  options?: { expiresAt?: number | null; now?: number },
): Record<string, string> {
  if (ttl <= 0) return {}
  const expiresAt = options?.expiresAt ?? null
  if (expiresAt !== null) {
    const now = options?.now ?? Date.now()
    const remaining = Math.max(0, Math.floor((expiresAt - now) / 1000))
    const clamped = Math.min(ttl, remaining)
    if (clamped <= 0) return { [CDN_CACHE_HEADER]: "no-store" }
    return {
      [CDN_CACHE_HEADER]: `max-age=${clamped}`,
      [EDGE_MARK_HEADER]: "1",
    }
  }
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

export function isEdgeCacheable(request: CacheableRequest, ttl: number) {
  if (!hasCacheableRequestShape(request, ttl)) return false
  const path = request.nextUrl.pathname
  return PUBLIC_VIEW.test(path) && !NOT_LINKS.has(path.replace(/\/$/, ""))
}

export function isGuestNewEdgeCacheable(request: CacheableRequest, ttl: number) {
  if (!hasCacheableRequestShape(request, ttl)) return false
  const path = request.nextUrl.pathname
  return path === "/new" || path === "/new/"
}

export function edgeCachedUrls(slug: string, origins: string[]) {
  const path = `/${slug}`
  return [...new Set(origins.filter(Boolean))].flatMap((origin) =>
    ["", "/embed", "/preview", "/raw"].map((view) => `${origin}${path}${view}`),
  )
}

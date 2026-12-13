import { type NextRequest, NextResponse } from "next/server"

import { RETURN_TO_HEADER } from "@/lib/auth-redirect"
import {
  cdnCacheHeaders,
  EDGE_CACHE_HEADER,
  edgeCacheTtl,
  isEdgeCacheable,
  isGuestNewEdgeCacheable,
} from "@/lib/edge-cache"
import { hasFeature, shareUrlForEdition } from "@/lib/edition"
import { ROUTE_SEPARATOR } from "@/lib/pastes/links"

const CUSTOM_SHARE_RE = /^\/(?:@|%40)([a-z0-9_-]{3,30})\/([A-Za-z0-9_-]{1,40})(\/[^/]+)?\/?$/i
const CUSTOM_PASTE_RE =
  /^\/pastes\/(?:@|%40)([a-z0-9_-]{3,30})\/([A-Za-z0-9_-]{1,40})(\/[^/]+)?\/?$/i
const APP_PATH_RE =
  /^\/(?:abuse|api|\.well-known|_guest|_next|_site|analytics|collections|dashboard|demo|dev|docs|forgot-password|new|oauth|pastes|reset-password|secrets|secret-share|settings|shared|sign-in|sign-up|starred|templates|trash|welcome)(?:\/|$)/
const PROFILE_RE = /^\/(?:@|%40)([^/]+)$/i
const GUEST_RE = /^\/_guest(?:\/|$)/
const PROFILE_INTERNAL_RE = /^\/_profile(?:\/|$)/
const INTERNAL_SEGMENT_RE = /^(\/pastes)?\/([a-z0-9_-]{3,30})~([A-Za-z0-9_-]{1,40})(\/.*)?$/
const RAW_OR_EMBED_RE = /\/(?:raw|embed)(?:\/|$)/
const SHARE_REDIRECT_APP_RE =
  /^\/(?:sign-in|sign-up|forgot-password|reset-password|dashboard|analytics|new|oauth|pastes|settings|shared|starred|templates|trash|collections|secrets|welcome)(?:\/|$)/
const Q_ZERO_RE = /^q=0(?:\.0*)?$/
const STATIC_ROOT_FILES = new Set([
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
])

// Custom links live at /@<handle>/<name>, and the paste pages below them at /@<handle>/<name>/raw
// and so on. Next.js routes one segment per dynamic folder, so these are served from the
// internal segment "<handle>~<name>" that the [slug] routes read back with slugFromRoute.
function customLinkRoute(path: string, prefix: "" | "/pastes") {
  const match = (prefix === "" ? CUSTOM_SHARE_RE : CUSTOM_PASTE_RE).exec(path)
  if (!match?.[1] || !match[2]) return null
  return `${prefix}/${match[1].toLowerCase()}${ROUTE_SEPARATOR}${match[2]}${match[3] ?? ""}`
}

// Demo data resets on a schedule. Self-hosted shares stay out of search results by default.
// The flags are read at runtime, after next.config.ts headers are fixed at build time.
const demoFlag = /^(?:true|1|yes|on)$/i

// The app's own pages and routes, as opposed to share links and their views.
function isAppPath(path: string) {
  return APP_PATH_RE.test(path)
}

// Whether the request asks for Markdown: the agent view of a share link.
function acceptsMarkdown(request: NextRequest) {
  const accept = request.headers.get("accept")
  if (!accept?.toLowerCase().includes("text/markdown")) return false
  return accept.split(",").some((range) => {
    const [type, ...parameters] = range.trim().toLowerCase().split(";")
    return (
      type === "text/markdown" && !parameters.some((parameter) => Q_ZERO_RE.test(parameter.trim()))
    )
  })
}

export function proxy(request: NextRequest) {
  // The page trusts EDGE_CACHE_HEADER only from here, so a visitor's own copy is dropped.
  const forwarded = new Headers(request.headers)
  forwarded.delete(EDGE_CACHE_HEADER)
  const ttl = edgeCacheTtl()
  const markdown = acceptsMarkdown(request)
  const shareCacheable =
    !markdown && !isAppPath(request.nextUrl.pathname) && isEdgeCacheable(request, ttl)
  const guestNewCacheable =
    !markdown &&
    !demoFlag.test(process.env.DEMO_MODE?.trim() ?? "") &&
    isGuestNewEdgeCacheable(request, ttl)
  if (shareCacheable) forwarded.set(EDGE_CACHE_HEADER, "1")
  const response = route(request, forwarded)
  if ((shareCacheable || guestNewCacheable) && !response.headers.has("location")) {
    for (const [name, value] of Object.entries(cdnCacheHeaders(ttl)))
      response.headers.set(name, value)
  }
  if (!hasFeature("discovery")) response.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive")
  else if (demoFlag.test(process.env.DEMO_MODE?.trim() ?? ""))
    response.headers.set("X-Robots-Tag", "noindex, nofollow")
  return response
}

// When SHARE_URL puts share links on their own domain and that domain points at this app too,
// keep the share domain for share links only: app pages there redirect to the app's domain
// (BETTER_AUTH_URL). Without SHARE_URL, or when both are the same domain, nothing changes.
function route(request: NextRequest, forwarded: Headers) {
  const path = request.nextUrl.pathname
  // The Next.js client sends page actions with Next-Action, and multipart uploads use API
  // routes. Reject other multipart page posts before Next tries to decode them.
  if (
    request.method === "POST" &&
    !path.startsWith("/api/") &&
    !request.headers.has("next-action") &&
    request.headers.get("content-type")?.startsWith("multipart/form-data")
  ) {
    return new NextResponse(null, { status: 400 })
  }

  if (path === "/templates" && !hasFeature("gallery")) {
    return new NextResponse("Not found", { status: 404 })
  }

  // Public profiles live at /@<handle>. A folder named @handle would be a parallel route slot, so
  // the page sits at the internal /_profile/<handle> and only the /@ address is served.
  const profile = PROFILE_RE.exec(path)
  if (profile) {
    const url = request.nextUrl.clone()
    url.pathname = `/_profile/${profile[1]}`
    return NextResponse.rewrite(url, { request: { headers: forwarded } })
  }
  if (GUEST_RE.test(path)) {
    const url = request.nextUrl.clone()
    url.pathname = "/new"
    return NextResponse.redirect(url, 308)
  }
  if (PROFILE_INTERNAL_RE.test(path)) {
    const url = request.nextUrl.clone()
    url.pathname = `/@${path.split("/")[2] ?? ""}`
    return NextResponse.redirect(url, 308)
  }
  // The internal segment is never an address of its own.
  const internal = INTERNAL_SEGMENT_RE.exec(path)
  if (internal) {
    const url = request.nextUrl.clone()
    url.pathname = `${internal[1] ?? ""}/@${internal[2]}/${internal[3]}${internal[4] ?? ""}`
    return NextResponse.redirect(url, 308)
  }
  const appPath = isAppPath(path)
  const markdown = acceptsMarkdown(request)
  if (
    request.method === "GET" &&
    markdown &&
    path !== "/" &&
    !appPath &&
    !RAW_OR_EMBED_RE.test(path) &&
    !STATIC_ROOT_FILES.has(path)
  ) {
    const url = request.nextUrl.clone()
    url.pathname = `/api/agent-share${path}`
    return NextResponse.rewrite(url, {
      headers: { vary: "Accept, Cookie" },
      request: { headers: forwarded },
    })
  }
  const shareRoute = customLinkRoute(path, "")
  if (shareRoute) {
    const url = request.nextUrl.clone()
    url.pathname = shareRoute
    return NextResponse.rewrite(url, { request: { headers: forwarded } })
  }
  // The workspace pages of a custom link: /pastes/@<handle>/<name> and its /edit.
  const next = () => {
    const pasteRoute = customLinkRoute(path, "/pastes")
    if (!pasteRoute) {
      // Tells requireSession which page to return to after sign-in, replacing any client value.
      const headers = new Headers(forwarded)
      headers.set(RETURN_TO_HEADER, `${path}${request.nextUrl.search}`)
      // Anonymous GET /new without a session cookie renders the lightweight guest route so
      // visitors do not download AppShell, Sidebar, or drag-and-drop bundles.
      const cookiePrefix = process.env.COOKIE_PREFIX?.trim() || "better-auth"
      const hasSessionCookie = (request.headers.get("cookie") ?? "").includes(
        `${cookiePrefix}.session_token=`,
      )
      if (
        (request.method === "GET" || request.method === "HEAD") &&
        (path === "/new" || path === "/new/") &&
        !hasSessionCookie &&
        !demoFlag.test(process.env.DEMO_MODE?.trim() ?? "") &&
        !request.nextUrl.searchParams.has("claim")
      ) {
        const url = request.nextUrl.clone()
        url.pathname = "/_guest/new"
        return NextResponse.rewrite(url, { request: { headers } })
      }
      return NextResponse.next({ request: { headers } })
    }
    const url = request.nextUrl.clone()
    url.pathname = pasteRoute
    return NextResponse.rewrite(url, { request: { headers: forwarded } })
  }
  if (path !== "/" && !SHARE_REDIRECT_APP_RE.test(path) && !path.startsWith("/api/auth/"))
    return next()
  const shareUrl = shareUrlForEdition(process.env.SHARE_URL)
  const appUrl = process.env.BETTER_AUTH_URL?.trim()
  if (!shareUrl || !appUrl) return next()

  const shareHost = new URL(shareUrl).host
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  if (host !== shareHost || shareHost === new URL(appUrl).host) return next()

  const { pathname, search } = request.nextUrl
  return NextResponse.redirect(new URL(`${pathname}${search}`, appUrl), 308)
}

// The app's own pages; everything else (share links, raw files, assets) is served on any domain.
export const config = {
  matcher: [
    "/((?!_next|api|_site).*)",
    "/",
    "/(sign-in|sign-up|forgot-password|reset-password|dashboard|analytics|new|oauth|pastes|settings|shared|starred|trash|collections|secrets|welcome)/:path*",
    "/api/auth/:path*",
  ],
}

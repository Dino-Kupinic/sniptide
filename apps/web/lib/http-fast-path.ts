import "server-only"

import { type IncomingMessage, Server, type ServerResponse } from "node:http"
import { gunzipSync } from "node:zlib"

import { sql } from "drizzle-orm"

import { PEER_ADDRESS_HEADER } from "@/lib/client-ip"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import { CDN_CACHE_HEADER, cdnCacheHeaders, EDGE_MARK_HEADER, edgeCacheTtl } from "@/lib/edge-cache"
import { hasFeature } from "@/lib/edition"
import { handleApiFastPath } from "@/lib/http-fast-path-api"
import {
  etagMatches,
  isProductionCacheEnabled,
  markShareResponseCacheable,
  type ShareCaptureSlot,
  shareCaptureStorage,
} from "@/lib/http-fast-path-shared"
import { serveStaticAsset } from "@/lib/http-fast-path-static"
import { defaultLocale, localeCookie, resolveLocale } from "@/lib/i18n/config"
import { recordPasteEvent } from "@/lib/pastes/events"
import { isHumanVisit } from "@/lib/pastes/hit"
import {
  type CachedHtmlEntry,
  type EncodedPayload,
  ensureRawEncoded,
  getCachedHtmlResponse,
  getCachedRaw,
  setCachedHtmlResponse,
} from "@/lib/pastes/read-cache"
import { utcDay } from "@/lib/pastes/shared-access"
import { enqueueBufferedVisit } from "@/lib/pastes/visits"
import { retryAfterSecondsFromHeaders, retryAfterSecondsMeteredSync } from "@/lib/public-limits"

const MAX_CAPTURE_BYTES = 512 * 1024
const MAX_SHARE_INFLIGHT_KEYS = 256
const MAX_SHARE_WAITERS_PER_KEY = 256

interface ShareWaiter {
  request: IncomingMessage
  response: ServerResponse
  dispatch: () => boolean
  embed: boolean
  edgeCached: boolean
  settled: boolean
}

const APP_PATH_RE =
  /^\/(?:abuse|api|\.well-known|_guest|_next|_site|analytics|collections|dashboard|demo|dev|docs|forgot-password|new|oauth|pastes|reset-password|secrets|secret-share|settings|shared|sign-in|sign-up|starred|templates|trash|welcome)(?:\/|$)/
const RAW_CUSTOM_RE = /^\/(?:@|%40)([a-z0-9_-]{3,30})\/([A-Za-z0-9_-]{1,40})\/raw$/i
const RAW_PLAIN_RE = /^\/([A-Za-z0-9_-]{1,40})\/raw$/
const SHARE_CUSTOM_RE = /^\/(?:@|%40)([a-z0-9_-]{3,30})\/([A-Za-z0-9_-]{1,40})(\/embed)?$/i
const SHARE_PLAIN_RE = /^\/([A-Za-z0-9_-]{1,40})(\/embed)?$/
const PREVIEW_HOST_RE = /^(?:pr-.*|[0-9]+\..*)$/
const STATIC_FILES = new Set([
  "/copyright",
  "/favicon.ico",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/manifest.json",
  "/apple-icon.png",
  "/icon0.svg",
  "/icon1.png",
])
const ROUTER_HEADERS = [
  "rsc",
  "next-action",
  "next-router-prefetch",
  "next-router-state-tree",
  "next-router-segment-prefetch",
] as const

const RAW_BASE_HEADERS: Record<string, string> = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  vary: "Accept-Encoding",
}

const SKIP_CACHED_HEADERS = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "date",
  "etag",
  "keep-alive",
  "set-cookie",
  "transfer-encoding",
])

export { etagMatches, markShareResponseCacheable }

const globals = globalThis as typeof globalThis & {
  __sniptideFastPathInstalled?: boolean
  __sniptideServerReady?: boolean
  __sniptideServerReadyPromise?: Promise<void>
  __sniptideResolveServerReady?: () => void
  __sniptideShareInFlight?: Map<string, ShareWaiter[]>
}

function shareInFlightMap() {
  globals.__sniptideShareInFlight ??= new Map()
  return globals.__sniptideShareInFlight
}

function waitForServerReady(): Promise<void> {
  if (globals.__sniptideServerReady) return Promise.resolve()
  if (!globals.__sniptideServerReadyPromise) {
    globals.__sniptideServerReadyPromise = new Promise<void>((resolve) => {
      globals.__sniptideResolveServerReady = resolve
    })
  }
  return globals.__sniptideServerReadyPromise
}

export function markServerReady() {
  globals.__sniptideServerReady = true
  globals.__sniptideResolveServerReady?.()
  globals.__sniptideResolveServerReady = undefined
}

const HEALTH_OK_BODY = Buffer.from('{"ok":true}')
const HEALTH_ERR_BODY = Buffer.from('{"ok":false}')
const HEALTH_OK_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store",
  "content-length": String(HEALTH_OK_BODY.byteLength),
}
const HEALTH_ERR_HEADERS = {
  "content-type": "application/json",
  "cache-control": "no-store",
  "content-length": String(HEALTH_ERR_BODY.byteLength),
}

function serveHealthFastPath(request: IncomingMessage, response: ServerResponse): boolean {
  void waitForServerReady()
    .then(() => getDb().execute(sql`select 1`))
    .then(() => {
      if (response.destroyed || response.writableEnded) return
      response.writeHead(200, HEALTH_OK_HEADERS)
      response.end(request.method === "HEAD" ? undefined : HEALTH_OK_BODY)
    })
    .catch(() => {
      if (response.destroyed || response.writableEnded) return
      response.writeHead(503, HEALTH_ERR_HEADERS)
      response.end(request.method === "HEAD" ? undefined : HEALTH_ERR_BODY)
    })
  return true
}

const FAST_PATH_HELPERS = { pickEncoding, etagMatches, headerString }

export function pickEncoding(acceptEncoding: string | undefined): "br" | "gzip" | "identity" {
  if (!acceptEncoding) return "identity"
  const lower = acceptEncoding.toLowerCase()
  let br = false
  let gzip = false
  for (const part of lower.split(",")) {
    const [rawName, ...params] = part.trim().split(";")
    const name = rawName?.trim()
    if (name !== "br" && name !== "gzip") continue
    const disabled = params.some((p) => /^q=0(?:\.0*)?$/.test(p.trim()))
    if (disabled) continue
    if (name === "br") br = true
    else if (name === "gzip") gzip = true
  }
  return br ? "br" : gzip ? "gzip" : "identity"
}

function selectPayloadBuffer(
  payload: EncodedPayload,
  acceptEncoding: string | undefined,
): { body: Buffer; encoding: "br" | "gzip" | null } {
  const pref = pickEncoding(acceptEncoding)
  if (pref === "br" && payload.brBuf) return { body: payload.brBuf, encoding: "br" }
  if ((pref === "gzip" || pref === "br") && payload.gzipBuf) {
    return { body: payload.gzipBuf, encoding: "gzip" }
  }
  return { body: payload.rawBuf, encoding: null }
}

function headerString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(", ") : value
}

const VISITOR_HEADER_NAMES = [
  "user-agent",
  "purpose",
  "sec-purpose",
  "next-router-prefetch",
  "x-moz",
  "x-purpose",
  PEER_ADDRESS_HEADER,
  "x-sniptide-client-ip",
  "x-sniptide-proxy-secret",
  "cf-connecting-ip",
  "x-real-ip",
  "x-forwarded-for",
  "x-forwarded-host",
  "host",
  "referer",
  "cf-ipcountry",
  "x-vercel-ip-country",
  "cloudfront-viewer-country",
] as const

function toVisitorHeaders(raw: IncomingMessage["headers"]): Headers {
  const headers = new Headers()
  for (const name of VISITOR_HEADER_NAMES) {
    const value = raw[name]
    if (value === undefined) continue
    headers.set(name, Array.isArray(value) ? value.join(", ") : value)
  }
  return headers
}

function hasPersonalCookie(cookieHeader: string | undefined): boolean {
  if (!cookieHeader) return false
  return cookieHeader.includes("session_token=") || cookieHeader.includes("sniptide_unlock_")
}

function readCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined
  const prefix = `${name}=`
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length)
  }
  return undefined
}

function acceptsMarkdownHeader(accept: string | undefined): boolean {
  if (!accept?.toLowerCase().includes("text/markdown")) return false
  return accept.split(",").some((range) => {
    const [type, ...params] = range.trim().toLowerCase().split(";")
    return type === "text/markdown" && !params.some((p) => /^q=0(?:\.0*)?$/.test(p.trim()))
  })
}

function parseRawRoute(rawUrl: string): { slug: string; requestedFile: string | null } | null {
  const qIndex = rawUrl.indexOf("?")
  const pathname = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex)
  if (APP_PATH_RE.test(pathname)) return null
  let slug: string
  const custom = RAW_CUSTOM_RE.exec(pathname)
  if (custom?.[1] && custom[2]) {
    slug = `@${custom[1].toLowerCase()}/${custom[2]}`
  } else {
    const plain = RAW_PLAIN_RE.exec(pathname)
    if (!plain?.[1]) return null
    slug = plain[1]
  }
  let requestedFile: string | null = null
  if (qIndex !== -1) {
    const search = rawUrl.slice(qIndex + 1)
    if (search.length > 0) {
      const params = new URLSearchParams(search)
      if (params.has("download")) return null
      for (const key of params.keys()) {
        if (key !== "file") return null
      }
      requestedFile = params.get("file")
    }
  }
  return { slug, requestedFile }
}

function parseShareRoute(rawUrl: string): { slug: string; embed: boolean } | null {
  if (rawUrl.includes("?")) return null
  if (STATIC_FILES.has(rawUrl) || APP_PATH_RE.test(rawUrl)) return null
  const custom = SHARE_CUSTOM_RE.exec(rawUrl)
  if (custom?.[1] && custom[2]) {
    return { slug: `@${custom[1].toLowerCase()}/${custom[2]}`, embed: Boolean(custom[3]) }
  }
  const plain = SHARE_PLAIN_RE.exec(rawUrl)
  if (!plain?.[1]) return null
  return { slug: plain[1], embed: Boolean(plain[2]) }
}

function isPreviewHost(headers: IncomingMessage["headers"]): boolean {
  const host = headerString(headers.host) ?? ""
  return PREVIEW_HOST_RE.test(host)
}

function writeRawResponse(
  request: IncomingMessage,
  response: ServerResponse,
  cached: NonNullable<ReturnType<typeof getCachedRaw>>,
  requestedFile: string | null,
  webHeaders: Headers,
  retryAfter: number | null,
) {
  if (response.destroyed || response.writableEnded) return
  if (retryAfter) {
    const body = "Too many requests"
    response.writeHead(429, {
      "content-type": "text/plain; charset=utf-8",
      "content-length": String(Buffer.byteLength(body)),
      "retry-after": String(retryAfter),
      "cache-control": "private, no-store",
      [CDN_CACHE_HEADER]: "no-store",
    })
    response.end(request.method === "HEAD" ? undefined : body)
    return
  }

  const encoded = ensureRawEncoded(cached)
  const config = getConfig()
  const headers: Record<string, string> = {
    ...RAW_BASE_HEADERS,
    etag: encoded.etag,
    "x-robots-tag":
      !hasFeature("discovery") || isPreviewHost(request.headers)
        ? "noindex, nofollow, noarchive"
        : config.demoMode
          ? "noindex, nofollow"
          : "noindex",
  }

  if (requestedFile === null) {
    Object.assign(
      headers,
      cdnCacheHeaders(config.edgeCache.ttl, { expiresAt: cached.pasteExpiresAt }),
    )
  }

  void recordPasteEvent(cached.id, "raw", webHeaders)

  if (etagMatches(headerString(request.headers["if-none-match"]), encoded.etag)) {
    response.writeHead(304, headers)
    response.end()
    return
  }

  const { body, encoding } = selectPayloadBuffer(
    encoded,
    headerString(request.headers["accept-encoding"]),
  )
  if (encoding) headers["content-encoding"] = encoding
  headers["content-length"] = String(body.byteLength)
  response.writeHead(200, headers)
  response.end(request.method === "HEAD" ? undefined : body)
}

function serveRawHit(
  request: IncomingMessage,
  response: ServerResponse,
  slug: string,
  requestedFile: string | null,
  force?: boolean,
): boolean {
  const cached = getCachedRaw(slug, requestedFile, force ? { force: true } : undefined)
  if (!cached) return false

  const webHeaders = toVisitorHeaders(request.headers)
  if (isProductionCacheEnabled(force)) {
    const retryAfter = retryAfterSecondsMeteredSync(webHeaders, "raw")
    writeRawResponse(request, response, cached, requestedFile, webHeaders, retryAfter)
    return true
  }
  void retryAfterSecondsFromHeaders(webHeaders, "raw")
    .then((retryAfter) => {
      writeRawResponse(request, response, cached, requestedFile, webHeaders, retryAfter)
    })
    .catch(() => {
      if (!response.headersSent && !response.destroyed) {
        response.statusCode = 500
        response.end("Internal Server Error")
      }
    })
  return true
}

function captureResponseHeaders(response: ServerResponse): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of response.getHeaderNames()) {
    const lower = name.toLowerCase()
    if (SKIP_CACHED_HEADERS.has(lower)) continue
    const val = response.getHeader(name)
    if (val === undefined) continue
    out[lower] = Array.isArray(val) ? val.join(", ") : String(val)
  }
  return out
}

function applyExpiryCdnHeaders(
  headers: Record<string, string>,
  expiresAt: number | null,
): Record<string, string> {
  if (expiresAt === null) return headers
  const cdnKey = Object.keys(headers).find(
    (key) => key.toLowerCase() === CDN_CACHE_HEADER.toLowerCase(),
  )
  if (!cdnKey) return headers
  const next = { ...headers }
  const clamped = cdnCacheHeaders(edgeCacheTtl(), { expiresAt })
  if (clamped[CDN_CACHE_HEADER]) {
    next[cdnKey] = clamped[CDN_CACHE_HEADER]
  } else {
    delete next[cdnKey]
  }
  const markKey = Object.keys(next).find(
    (key) => key.toLowerCase() === EDGE_MARK_HEADER.toLowerCase(),
  )
  if (!clamped[EDGE_MARK_HEADER] && markKey) delete next[markKey]
  return next
}

function clampResponseEdgeCache(response: ServerResponse, expiresAt: number | null | undefined) {
  if (expiresAt === null || expiresAt === undefined || response.headersSent) return
  if (response.getHeader(CDN_CACHE_HEADER) === undefined) return
  const clamped = cdnCacheHeaders(edgeCacheTtl(), { expiresAt })
  if (clamped[CDN_CACHE_HEADER]) {
    response.setHeader(CDN_CACHE_HEADER, clamped[CDN_CACHE_HEADER])
  } else {
    response.removeHeader(CDN_CACHE_HEADER)
  }
  if (!clamped[EDGE_MARK_HEADER]) response.removeHeader(EDGE_MARK_HEADER)
}

function writeCachedHtmlResponse(
  request: IncomingMessage,
  response: ServerResponse,
  cached: CachedHtmlEntry,
  embed: boolean,
  edgeCached: boolean,
): boolean {
  if (response.destroyed || response.writableEnded) return true
  if (!embed && !edgeCached && cached.pasteId && request.headers["user-agent"]) {
    const webHeaders = toVisitorHeaders(request.headers)
    if (isHumanVisit(webHeaders)) {
      enqueueBufferedVisit(cached.pasteId, utcDay(Date.now()))
      void recordPasteEvent(cached.pasteId, "view", webHeaders)
    }
  }

  if (etagMatches(headerString(request.headers["if-none-match"]), cached.etag)) {
    response.writeHead(304, applyExpiryCdnHeaders(cached.notModifiedHeaders, cached.pasteExpiresAt))
    response.end()
    return true
  }

  const pref = pickEncoding(headerString(request.headers["accept-encoding"]))
  let body: Buffer
  let headers: Record<string, string>
  if (pref === "br" && cached.brBuf && cached.brHeaders) {
    body = cached.brBuf
    headers = cached.brHeaders
  } else if ((pref === "gzip" || pref === "br") && cached.gzipBuf && cached.gzipHeaders) {
    body = cached.gzipBuf
    headers = cached.gzipHeaders
  } else {
    body = cached.rawBuf
    headers = cached.rawHeaders
  }
  response.writeHead(200, applyExpiryCdnHeaders(headers, cached.pasteExpiresAt))
  response.end(request.method === "HEAD" ? undefined : body)
  return true
}

function handleShareRequest(
  request: IncomingMessage,
  response: ServerResponse,
  route: { slug: string; embed: boolean },
  dispatch: () => boolean,
  force?: boolean,
): boolean {
  const { slug, embed } = route
  for (const name of ROUTER_HEADERS) {
    if (request.headers[name] !== undefined) return dispatch()
  }
  if (acceptsMarkdownHeader(headerString(request.headers.accept))) return dispatch()
  if (getConfig().demoMode) return dispatch()

  const cookieHeader = headerString(request.headers.cookie)
  const locale = resolveLocale(
    readCookieValue(cookieHeader, localeCookie),
    headerString(request.headers["accept-language"]) ?? null,
  )
  const ttl = edgeCacheTtl()
  const hasLocaleCookie = readCookieValue(cookieHeader, localeCookie) !== undefined
  const edgeCached = ttl > 0 && !hasLocaleCookie && locale === defaultLocale
  const host = (
    headerString(request.headers["x-forwarded-host"]) ??
    headerString(request.headers.host) ??
    ""
  )
    .split(",")[0]
    ?.trim()
    .toLowerCase()
  const variant = `${embed ? "e" : "s"}:${locale}:${edgeCached ? 1 : 0}:${host}`

  const cached = getCachedHtmlResponse(slug, variant, force ? { force: true } : undefined)
  if (cached) {
    return writeCachedHtmlResponse(request, response, cached, embed, edgeCached)
  }

  const inFlight = shareInFlightMap()
  const flightKey = `${slug}\0${variant}`
  const existingWaiters = inFlight.get(flightKey)
  if (existingWaiters && existingWaiters.length < MAX_SHARE_WAITERS_PER_KEY) {
    const waiter: ShareWaiter = { request, response, dispatch, embed, edgeCached, settled: false }
    response.once("close", () => {
      waiter.settled = true
    })
    existingWaiters.push(waiter)
    return true
  }

  if (request.method !== "GET") return dispatch()

  const waiters: ShareWaiter[] | null = inFlight.size < MAX_SHARE_INFLIGHT_KEYS ? [] : null
  if (waiters) inFlight.set(flightKey, waiters)
  let released = false
  const releaseWaiters = (stored: CachedHtmlEntry | null) => {
    if (released) return
    released = true
    if (!waiters) return
    inFlight.delete(flightKey)
    for (const waiter of waiters) {
      if (waiter.settled || waiter.response.destroyed || waiter.response.writableEnded) continue
      waiter.settled = true
      if (stored) {
        writeCachedHtmlResponse(
          waiter.request,
          waiter.response,
          stored,
          waiter.embed,
          waiter.edgeCached,
        )
      } else {
        waiter.dispatch()
      }
    }
  }
  response.once("close", () => releaseWaiters(null))
  response.once("error", () => releaseWaiters(null))

  const slot: ShareCaptureSlot = { meta: null }
  const chunks: Buffer[] = []
  let capturedBytes = 0
  let overflow = false

  const origWriteHead = response.writeHead
  const origWrite = response.write
  const origEnd = response.end

  const recordChunk = (chunk: unknown, encoding?: BufferEncoding) => {
    if (overflow || !chunk) return
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : typeof chunk === "string"
        ? Buffer.from(chunk, encoding ?? "utf8")
        : chunk instanceof Uint8Array
          ? Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
          : null
    if (!buf || buf.byteLength === 0) return
    capturedBytes += buf.byteLength
    if (capturedBytes > MAX_CAPTURE_BYTES) {
      overflow = true
      chunks.length = 0
      return
    }
    chunks.push(buf)
  }

  response.writeHead = function (
    this: ServerResponse,
    ...args: Parameters<ServerResponse["writeHead"]>
  ) {
    clampResponseEdgeCache(this, slot.meta?.pasteExpiresAt)
    return Reflect.apply(origWriteHead, this, args)
  } as ServerResponse["writeHead"]

  response.write = function (this: ServerResponse, ...args: Parameters<ServerResponse["write"]>) {
    clampResponseEdgeCache(this, slot.meta?.pasteExpiresAt)
    if (this.statusCode === 200) {
      recordChunk(args[0], typeof args[1] === "string" ? (args[1] as BufferEncoding) : undefined)
    }
    return Reflect.apply(origWrite, this, args)
  } as ServerResponse["write"]

  response.end = function (this: ServerResponse, ...args: Parameters<ServerResponse["end"]>) {
    clampResponseEdgeCache(this, slot.meta?.pasteExpiresAt)
    let stored: CachedHtmlEntry | null = null
    if (slot.meta && this.statusCode === 200 && !overflow) {
      if (typeof args[0] !== "function") {
        recordChunk(args[0], typeof args[1] === "string" ? (args[1] as BufferEncoding) : undefined)
      }
      const contentType = String(this.getHeader("content-type") ?? "").toLowerCase()
      if (
        !overflow &&
        chunks.length > 0 &&
        !this.getHeader("set-cookie") &&
        contentType.includes("text/html")
      ) {
        try {
          const firstChunk = chunks[0]
          const combined =
            chunks.length === 1 && firstChunk ? firstChunk : Buffer.concat(chunks, capturedBytes)
          const ce = String(this.getHeader("content-encoding") ?? "").toLowerCase()
          const rawBuf = ce === "gzip" ? gunzipSync(combined) : ce === "" ? combined : null
          if (rawBuf && rawBuf.byteLength <= MAX_CAPTURE_BYTES) {
            stored = setCachedHtmlResponse(
              slot.meta.slug,
              variant,
              {
                pasteId: slot.meta.pasteId,
                pasteExpiresAt: slot.meta.pasteExpiresAt,
                headers: captureResponseHeaders(this),
                rawBuf,
                existingGzip: ce === "gzip" ? combined : null,
              },
              force ? { force: true } : undefined,
            )
          }
        } catch {}
      }
    }
    const result = Reflect.apply(origEnd, this, args)
    releaseWaiters(stored)
    return result
  } as ServerResponse["end"]

  try {
    return shareCaptureStorage().run(slot, dispatch)
  } catch (error) {
    releaseWaiters(null)
    throw error
  }
}

export function handleFastPathRequest(
  request: IncomingMessage,
  response: ServerResponse,
  dispatch: () => boolean,
  options?: { force?: boolean; staticRoot?: string },
): boolean {
  const method = request.method
  if (method !== "GET" && method !== "HEAD") return dispatch()
  const rawUrl = request.url ?? "/"
  if (rawUrl === "/") return dispatch()
  if (rawUrl.startsWith("/_next/static/")) {
    if (serveStaticAsset(request, response, rawUrl, FAST_PATH_HELPERS, options?.staticRoot)) {
      return true
    }
    return dispatch()
  }
  if (rawUrl.startsWith("/_next/")) return dispatch()
  if (rawUrl === "/api/health") {
    if (serveHealthFastPath(request, response)) return true
    return dispatch()
  }
  if (rawUrl.startsWith("/api/v1/")) {
    return handleApiFastPath(request, response, rawUrl, dispatch, FAST_PATH_HELPERS, options?.force)
  }
  if (rawUrl.startsWith("/api/")) return dispatch()
  const cookieHeader = headerString(request.headers.cookie)
  if (hasPersonalCookie(cookieHeader)) return dispatch()

  const rawRoute = parseRawRoute(rawUrl)
  if (rawRoute) {
    if (serveRawHit(request, response, rawRoute.slug, rawRoute.requestedFile, options?.force)) {
      return true
    }
    return dispatch()
  }

  const shareRoute = parseShareRoute(rawUrl)
  if (shareRoute) {
    return handleShareRequest(request, response, shareRoute, dispatch, options?.force)
  }

  return dispatch()
}

export function installResponseFastPath() {
  if (process.env.NODE_ENV !== "production") return
  if (globals.__sniptideFastPathInstalled) return
  globals.__sniptideFastPathInstalled = true
  const original = Server.prototype.emit
  Server.prototype.emit = function (event: string | symbol, ...args: unknown[]) {
    if (event !== "request") return Reflect.apply(original, this, [event, ...args])
    return handleFastPathRequest(args[0] as IncomingMessage, args[1] as ServerResponse, () =>
      Reflect.apply(original, this, [event, ...args]),
    )
  }
}

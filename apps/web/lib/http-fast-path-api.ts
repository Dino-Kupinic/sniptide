import "server-only"

import type { IncomingMessage, ServerResponse } from "node:http"
import { gunzipSync } from "node:zlib"

import { meterReads, meterRequestSync } from "@/lib/api/meter"
import {
  type CachedApiEntry,
  getCachedApiResponse,
  setCachedApiResponse,
} from "@/lib/api/read-cache"
import { authenticateCachedSync, type TokenOwner } from "@/lib/api/tokens"
import { getConfig } from "@/lib/config"
import { type ApiCaptureSlot, apiCaptureStorage } from "@/lib/http-fast-path-shared"
import { type ActivitySurface, recordAccountRead } from "@/lib/instance-activity"
import { quotaHeaders } from "@/lib/rate-limit"

const MAX_API_CAPTURE_BYTES = 512 * 1024
const MAX_API_INFLIGHT_KEYS = 256
const MAX_API_WAITERS_PER_KEY = 256
const API_CACHEABLE_RE = /^\/api\/v1\/(?:pastes(?:\/[^/]+)?|collections(?:\/[^/]+\/pastes)?)$/

interface ApiWaiter {
  request: IncomingMessage
  response: ServerResponse
  dispatch: () => boolean
  owner: TokenOwner
  settled: boolean
}

const globals = globalThis as typeof globalThis & {
  __sniptideApiInFlight?: Map<string, ApiWaiter[]>
}

function apiInFlightMap() {
  globals.__sniptideApiInFlight ??= new Map()
  return globals.__sniptideApiInFlight
}

const API_BASE_HEADERS: Record<string, string> = {
  "content-type": "application/json",
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "strict-transport-security": "max-age=31536000",
  "x-frame-options": "DENY",
  vary: "Accept-Encoding, Authorization",
}

interface FastPathHelpers {
  pickEncoding: (acceptEncoding: string | undefined) => "br" | "gzip" | "identity"
  etagMatches: (ifNoneMatch: string | undefined, etag: string) => boolean
  headerString: (value: string | string[] | undefined) => string | undefined
}

function apiCacheKey(request: IncomingMessage, rawUrl: string, helpers: FastPathHelpers): string {
  const { shareUrl } = getConfig()
  if (shareUrl) return rawUrl
  const host =
    helpers.headerString(request.headers["x-forwarded-host"]) ??
    helpers.headerString(request.headers.host) ??
    "localhost:3000"
  const proto =
    helpers.headerString(request.headers["x-forwarded-proto"]) ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https")
  return `${proto}://${host}\0${rawUrl}`
}

function clientSurfaceFromNode(
  request: IncomingMessage,
  helpers: FastPathHelpers,
): ActivitySurface {
  const client = helpers.headerString(request.headers["x-sniptide-client"])
  if (client === "cli" || client === "mcp") return client
  return "api"
}

function applyRateHeaders(
  target: Record<string, string>,
  rateHeaders: Record<string, string | undefined>,
) {
  for (const [k, v] of Object.entries(rateHeaders)) {
    if (v) target[k] = v
  }
}

function writeCachedApiResponse(
  request: IncomingMessage,
  response: ServerResponse,
  owner: TokenOwner,
  cached: CachedApiEntry,
  helpers: FastPathHelpers,
): boolean {
  if (response.destroyed || response.writableEnded) return true
  const hit = meterRequestSync(owner)
  if (!hit) return false

  const rateHeaders = quotaHeaders(hit.quotas)
  if (!hit.allowed) {
    const body = JSON.stringify({ ok: false, error: "Too many requests. Slow down." })
    const outHeaders: Record<string, string> = {
      ...API_BASE_HEADERS,
      "content-length": String(Buffer.byteLength(body)),
      "retry-after": String(hit.retryAfterSeconds),
    }
    applyRateHeaders(outHeaders, rateHeaders)
    response.writeHead(429, outHeaders)
    response.end(request.method === "HEAD" ? undefined : body)
    return true
  }

  if (cached.readPasteIds.length > 0) {
    meterReads(cached.readPasteIds)
    recordAccountRead(owner.userId, clientSurfaceFromNode(request, helpers))
  }

  const outHeaders: Record<string, string> = { ...API_BASE_HEADERS, etag: cached.etag }
  applyRateHeaders(outHeaders, rateHeaders)
  if (helpers.etagMatches(helpers.headerString(request.headers["if-none-match"]), cached.etag)) {
    response.writeHead(304, outHeaders)
    response.end()
    return true
  }

  const pref = helpers.pickEncoding(helpers.headerString(request.headers["accept-encoding"]))
  let body: Buffer
  if (pref === "br" && cached.brBuf) {
    body = cached.brBuf
    outHeaders["content-encoding"] = "br"
  } else if ((pref === "gzip" || pref === "br") && cached.gzipBuf) {
    body = cached.gzipBuf
    outHeaders["content-encoding"] = "gzip"
  } else {
    body = cached.rawBuf
  }
  outHeaders["content-length"] = String(body.byteLength)
  response.writeHead(200, outHeaders)
  response.end(request.method === "HEAD" ? undefined : body)
  return true
}

export function handleApiFastPath(
  request: IncomingMessage,
  response: ServerResponse,
  rawUrl: string,
  dispatch: () => boolean,
  helpers: FastPathHelpers,
  force?: boolean,
): boolean {
  const qIndex = rawUrl.indexOf("?")
  const pathname = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex)
  if (!API_CACHEABLE_RE.test(pathname)) return dispatch()

  const authHeader = helpers.headerString(request.headers.authorization)
  if (!authHeader?.startsWith("Bearer snpt_")) return dispatch()

  const cacheKey = apiCacheKey(request, rawUrl, helpers)
  const warmOwner = authenticateCachedSync(authHeader, force ? { force: true } : undefined)
  const owner = warmOwner?.scopes.includes("read") ? warmOwner : null
  if (owner) {
    const cached = getCachedApiResponse(owner.userId, cacheKey, force ? { force: true } : undefined)
    if (cached && writeCachedApiResponse(request, response, owner, cached, helpers)) return true
  }

  // Coalesce concurrent misses for an already-authenticated owner on the same URL behind one
  // leader render; each follower still runs its own token rate-limit check when released.
  const inFlight = apiInFlightMap()
  const flightKey = owner ? `${owner.userId}\0${cacheKey}` : null
  if (owner && flightKey) {
    const existingWaiters = inFlight.get(flightKey)
    if (existingWaiters && existingWaiters.length < MAX_API_WAITERS_PER_KEY) {
      const waiter: ApiWaiter = { request, response, dispatch, owner, settled: false }
      response.once("close", () => {
        waiter.settled = true
      })
      existingWaiters.push(waiter)
      return true
    }
  }

  // Cache miss on GET: capture verified 200 JSON responses to populate the owner read cache.
  if (request.method !== "GET") return dispatch()

  const waiters: ApiWaiter[] | null = flightKey && inFlight.size < MAX_API_INFLIGHT_KEYS ? [] : null
  if (waiters && flightKey) inFlight.set(flightKey, waiters)
  let released = false
  const releaseWaiters = (stored: CachedApiEntry | null) => {
    if (released) return
    released = true
    if (!waiters || !flightKey) return
    inFlight.delete(flightKey)
    for (const waiter of waiters) {
      if (waiter.settled || waiter.response.destroyed || waiter.response.writableEnded) continue
      waiter.settled = true
      if (
        stored &&
        stored.ownerId === waiter.owner.userId &&
        writeCachedApiResponse(waiter.request, waiter.response, waiter.owner, stored, helpers)
      ) {
        continue
      }
      waiter.dispatch()
    }
  }
  response.once("close", () => releaseWaiters(null))
  response.once("error", () => releaseWaiters(null))

  const slot: ApiCaptureSlot = { meta: null }
  const chunks: Buffer[] = []
  let capturedBytes = 0
  let overflow = false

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
    if (capturedBytes > MAX_API_CAPTURE_BYTES) {
      overflow = true
      chunks.length = 0
      return
    }
    chunks.push(buf)
  }

  response.write = function (this: ServerResponse, ...args: Parameters<ServerResponse["write"]>) {
    if (this.statusCode === 200) {
      recordChunk(args[0], typeof args[1] === "string" ? (args[1] as BufferEncoding) : undefined)
    }
    return Reflect.apply(origWrite, this, args)
  } as ServerResponse["write"]

  response.end = function (this: ServerResponse, ...args: Parameters<ServerResponse["end"]>) {
    let stored: CachedApiEntry | null = null
    if (slot.meta && this.statusCode === 200 && !overflow) {
      if (typeof args[0] !== "function") {
        recordChunk(args[0], typeof args[1] === "string" ? (args[1] as BufferEncoding) : undefined)
      }
      const contentType = String(this.getHeader("content-type") ?? "").toLowerCase()
      if (!overflow && chunks.length > 0 && contentType.includes("application/json")) {
        try {
          const firstChunk = chunks[0]
          const combined =
            chunks.length === 1 && firstChunk ? firstChunk : Buffer.concat(chunks, capturedBytes)
          const ce = String(this.getHeader("content-encoding") ?? "").toLowerCase()
          const rawBuf = ce === "gzip" ? gunzipSync(combined) : ce === "" ? combined : null
          if (rawBuf && rawBuf.byteLength <= MAX_API_CAPTURE_BYTES) {
            stored = setCachedApiResponse(
              slot.meta.ownerId,
              cacheKey,
              {
                rawBuf,
                existingGzip: ce === "gzip" ? combined : null,
                earliestExpiresAt: slot.meta.earliestExpiresAt,
                readPasteIds: slot.meta.readPasteIds,
              },
              force ? { force: true } : undefined,
            )
          }
        } catch {
          // Never interfere with sending the response.
        }
      }
    }
    const result = Reflect.apply(origEnd, this, args)
    releaseWaiters(stored)
    return result
  } as ServerResponse["end"]

  try {
    return apiCaptureStorage().run(slot, dispatch)
  } catch (error) {
    releaseWaiters(null)
    throw error
  }
}

import "server-only"

import type { IncomingMessage, ServerResponse } from "node:http"
import { gunzipSync } from "node:zlib"
import { meterReads, meterRequestSync } from "@/lib/api/meter"
import { getCachedApiResponse, setCachedApiResponse } from "@/lib/api/read-cache"
import { authenticateCachedSync } from "@/lib/api/tokens"
import { getConfig } from "@/lib/config"
import { type ApiCaptureSlot, apiCaptureStorage } from "@/lib/http-fast-path-shared"
import { type ActivitySurface, recordAccountRead } from "@/lib/instance-activity"
import { quotaHeaders } from "@/lib/rate-limit"

const MAX_API_CAPTURE_BYTES = 512 * 1024
const API_CACHEABLE_RE = /^\/api\/v1\/(?:pastes(?:\/[^/]+)?|collections(?:\/[^/]+\/pastes)?)$/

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

function tryServeCachedApiHit(
  request: IncomingMessage,
  response: ServerResponse,
  authHeader: string,
  cacheKey: string,
  helpers: FastPathHelpers,
  force?: boolean,
): boolean {
  const owner = authenticateCachedSync(authHeader, force ? { force: true } : undefined)
  if (!owner?.scopes.includes("read")) return false
  const cached = getCachedApiResponse(owner.userId, cacheKey, force ? { force: true } : undefined)
  if (!cached) return false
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
  if (tryServeCachedApiHit(request, response, authHeader, cacheKey, helpers, force)) return true

  // Cache miss on GET: capture verified 200 JSON responses to populate the owner read cache.
  if (request.method !== "GET") return dispatch()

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
            setCachedApiResponse(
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
    return Reflect.apply(origEnd, this, args)
  } as ServerResponse["end"]

  return apiCaptureStorage().run(slot, dispatch)
}

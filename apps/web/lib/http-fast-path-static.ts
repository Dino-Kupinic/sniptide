import "server-only"

import { createHash } from "node:crypto"
import type * as fsTypes from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib"

function getRuntimeFs(): typeof fsTypes | null {
  const getter = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
  if (typeof getter !== "function") return null
  return (getter("node:fs") as typeof fsTypes | undefined) ?? null
}

const STATIC_PREFIX = "/_next/static/"
const MAX_STATIC_FILE_BYTES = 2 * 1024 * 1024
const MAX_STATIC_CACHE_BYTES = 32 * 1024 * 1024
const MAX_STATIC_ENTRIES = 256
const COMPRESS_MIN_BYTES = 256

const MIME_BY_EXT: Record<string, { type: string; compressible: boolean }> = {
  ".js": { type: "application/javascript; charset=utf-8", compressible: true },
  ".mjs": { type: "application/javascript; charset=utf-8", compressible: true },
  ".css": { type: "text/css; charset=utf-8", compressible: true },
  ".svg": { type: "image/svg+xml", compressible: true },
  ".json": { type: "application/json; charset=utf-8", compressible: true },
  ".map": { type: "application/json; charset=utf-8", compressible: true },
  ".woff2": { type: "font/woff2", compressible: false },
  ".woff": { type: "font/woff", compressible: false },
  ".png": { type: "image/png", compressible: false },
  ".jpg": { type: "image/jpeg", compressible: false },
  ".jpeg": { type: "image/jpeg", compressible: false },
  ".webp": { type: "image/webp", compressible: false },
  ".avif": { type: "image/avif", compressible: false },
  ".ico": { type: "image/x-icon", compressible: false },
}

interface CachedStaticAsset {
  etag: string
  rawBuf: Buffer
  gzipBuf: Buffer | null
  brBuf: Buffer | null
  notModifiedHeaders: Record<string, string>
  rawHeaders: Record<string, string>
  gzipHeaders: Record<string, string> | null
  brHeaders: Record<string, string> | null
  residentBytes: number
}

const globals = globalThis as typeof globalThis & {
  __sniptideStaticCache?: Map<string, CachedStaticAsset>
  __sniptideStaticCacheBytes?: number
  __sniptideStaticRoot?: string | null
}

function staticCache() {
  globals.__sniptideStaticCache ??= new Map()
  globals.__sniptideStaticCacheBytes ??= 0
  return globals.__sniptideStaticCache
}

export function clearStaticAssetCache() {
  globals.__sniptideStaticCache?.clear()
  globals.__sniptideStaticCacheBytes = 0
  globals.__sniptideStaticRoot = undefined
}

function resolveStaticRoot(): string | null {
  if (globals.__sniptideStaticRoot !== undefined) return globals.__sniptideStaticRoot
  const fs = getRuntimeFs()
  if (!fs) {
    globals.__sniptideStaticRoot = null
    return null
  }
  // Load node:fs through process.getBuiltinModule so Turbopack output file tracing does not
  // glob `apps/web/**` source and test directories into `.next/standalone`.
  const cwd = Reflect.apply(process.cwd, process, [])
  const sep = path.sep
  const candidates = [
    `${cwd}${sep}.next${sep}static`,
    `${cwd}${sep}apps${sep}web${sep}.next${sep}static`,
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      globals.__sniptideStaticRoot = candidate
      return candidate
    }
  }
  globals.__sniptideStaticRoot = null
  return null
}

function resolveSafeStaticPath(pathname: string, rootDir: string): string | null {
  if (!pathname.startsWith(STATIC_PREFIX)) return null
  const rel = pathname.slice(STATIC_PREFIX.length)
  if (!rel || rel.includes("\0") || rel.includes("\\")) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(rel)
  } catch {
    return null
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null
  const segments = decoded.split("/")
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return null
  }
  const cleanRoot = rootDir.endsWith(path.sep) ? rootDir.slice(0, -1) : rootDir
  return `${cleanRoot}${path.sep}${segments.join(path.sep)}`
}

function buildStaticEntry(
  rawBuf: Buffer,
  mime: { type: string; compressible: boolean },
): CachedStaticAsset {
  const digest = createHash("sha256").update(rawBuf).digest("base64url").slice(0, 16)
  const etag = `W/"s-${digest}"`
  let gzipBuf: Buffer | null = null
  let brBuf: Buffer | null = null
  if (mime.compressible && rawBuf.byteLength >= COMPRESS_MIN_BYTES) {
    const gz = gzipSync(rawBuf, { level: 6 })
    if (gz.byteLength < rawBuf.byteLength) gzipBuf = gz
    const br = brotliCompressSync(rawBuf, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
        [zlibConstants.BROTLI_PARAM_SIZE_HINT]: rawBuf.byteLength,
      },
    })
    if (br.byteLength < rawBuf.byteLength) brBuf = br
  }
  const notModifiedHeaders: Record<string, string> = {
    "content-type": mime.type,
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    etag,
    ...(mime.compressible ? { vary: "Accept-Encoding" } : {}),
  }
  const rawHeaders: Record<string, string> = {
    ...notModifiedHeaders,
    "content-length": String(rawBuf.byteLength),
  }
  const gzipHeaders = gzipBuf
    ? {
        ...notModifiedHeaders,
        "content-encoding": "gzip",
        "content-length": String(gzipBuf.byteLength),
      }
    : null
  const brHeaders = brBuf
    ? {
        ...notModifiedHeaders,
        "content-encoding": "br",
        "content-length": String(brBuf.byteLength),
      }
    : null
  const residentBytes = rawBuf.byteLength + (gzipBuf?.byteLength ?? 0) + (brBuf?.byteLength ?? 0)
  return {
    etag,
    rawBuf,
    gzipBuf,
    brBuf,
    notModifiedHeaders,
    rawHeaders,
    gzipHeaders,
    brHeaders,
    residentBytes,
  }
}

function loadStaticAsset(pathname: string, rootDir: string): CachedStaticAsset | null {
  const cache = staticCache()
  const existing = cache.get(pathname)
  if (existing) {
    cache.delete(pathname)
    cache.set(pathname, existing)
    return existing
  }
  const fullPath = resolveSafeStaticPath(pathname, rootDir)
  if (!fullPath) return null
  const mime = MIME_BY_EXT[path.extname(fullPath).toLowerCase()]
  if (!mime) return null
  const fs = getRuntimeFs()
  if (!fs) return null
  let size: number
  try {
    const stat = fs.statSync(fullPath)
    if (!stat.isFile() || stat.size > MAX_STATIC_FILE_BYTES) return null
    size = stat.size
  } catch {
    return null
  }
  if (size <= 0) return null
  let rawBuf: Buffer
  try {
    rawBuf = fs.readFileSync(fullPath)
  } catch {
    return null
  }
  const entry = buildStaticEntry(rawBuf, mime)
  if (entry.residentBytes > MAX_STATIC_CACHE_BYTES) return null

  while (
    cache.size > 0 &&
    ((globals.__sniptideStaticCacheBytes ?? 0) + entry.residentBytes > MAX_STATIC_CACHE_BYTES ||
      cache.size >= MAX_STATIC_ENTRIES)
  ) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    const oldest = cache.get(oldestKey)
    cache.delete(oldestKey)
    if (oldest) {
      globals.__sniptideStaticCacheBytes = Math.max(
        0,
        (globals.__sniptideStaticCacheBytes ?? 0) - oldest.residentBytes,
      )
    }
  }
  cache.set(pathname, entry)
  globals.__sniptideStaticCacheBytes =
    (globals.__sniptideStaticCacheBytes ?? 0) + entry.residentBytes
  return entry
}

export function serveStaticAsset(
  request: IncomingMessage,
  response: ServerResponse,
  rawUrl: string,
  helpers: {
    pickEncoding: (acceptEncoding: string | undefined) => "br" | "gzip" | "identity"
    etagMatches: (ifNoneMatch: string | undefined, etag: string) => boolean
    headerString: (value: string | string[] | undefined) => string | undefined
  },
  rootOverride?: string,
): boolean {
  const qIndex = rawUrl.indexOf("?")
  const pathname = qIndex === -1 ? rawUrl : rawUrl.slice(0, qIndex)
  if (!pathname.startsWith(STATIC_PREFIX)) return false
  const rootDir = rootOverride ?? resolveStaticRoot()
  if (!rootDir) return false

  const entry = loadStaticAsset(pathname, rootDir)
  if (!entry) return false

  if (helpers.etagMatches(helpers.headerString(request.headers["if-none-match"]), entry.etag)) {
    response.writeHead(304, entry.notModifiedHeaders)
    response.end()
    return true
  }

  const pref = helpers.pickEncoding(helpers.headerString(request.headers["accept-encoding"]))
  let body: Buffer
  let headers: Record<string, string>
  if (pref === "br" && entry.brBuf && entry.brHeaders) {
    body = entry.brBuf
    headers = entry.brHeaders
  } else if ((pref === "gzip" || pref === "br") && entry.gzipBuf && entry.gzipHeaders) {
    body = entry.gzipBuf
    headers = entry.gzipHeaders
  } else {
    body = entry.rawBuf
    headers = entry.rawHeaders
  }
  response.writeHead(200, headers)
  response.end(request.method === "HEAD" ? undefined : body)
  return true
}

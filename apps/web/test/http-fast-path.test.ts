import { beforeEach, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import type { IncomingMessage, ServerResponse } from "node:http"
import { brotliDecompressSync, gunzipSync } from "node:zlib"
import {
  etagMatches,
  handleFastPathRequest,
  markShareResponseCacheable,
  pickEncoding,
} from "@/lib/http-fast-path"
import {
  clearPasteReadCache,
  invalidatePasteReadCache,
  setCachedRaw,
} from "@/lib/pastes/read-cache"

function mockRequest(
  url: string,
  options: { method?: string; headers?: Record<string, string> } = {},
): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage
  req.url = url
  req.method = options.method ?? "GET"
  req.headers = { host: "sniptide.test", ...options.headers }
  return req
}

class MockResponse extends EventEmitter {
  statusCode = 200
  headersSent = false
  writableEnded = false
  destroyed = false
  headers = new Map<string, string | string[]>()
  chunks: Buffer[] = []

  setHeader(name: string, value: string | number | readonly string[]) {
    this.headers.set(name.toLowerCase(), Array.isArray(value) ? [...value] : String(value))
    return this
  }

  getHeader(name: string) {
    return this.headers.get(name.toLowerCase())
  }

  getHeaderNames() {
    return [...this.headers.keys()]
  }

  writeHead(statusCode: number, headers?: Record<string, string | string[]>) {
    this.statusCode = statusCode
    this.headersSent = true
    if (headers) {
      for (const [k, v] of Object.entries(headers)) this.setHeader(k, v)
    }
    return this
  }

  write(chunk: Buffer | string) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    return true
  }

  end(chunk?: Buffer | string) {
    if (chunk !== undefined) {
      this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    this.headersSent = true
    this.writableEnded = true
    this.emit("finish")
    return this
  }

  bodyBuffer() {
    return Buffer.concat(this.chunks)
  }
}

beforeEach(() => {
  clearPasteReadCache()
})

describe("http fast-path helpers", () => {
  test("pickEncoding prefers br over gzip and respects q=0 exclusions", () => {
    expect(pickEncoding(undefined)).toBe("identity")
    expect(pickEncoding("gzip, deflate, br")).toBe("br")
    expect(pickEncoding("gzip, br;q=0")).toBe("gzip")
    expect(pickEncoding("br;q=0.0, gzip;q=0")).toBe("identity")
    expect(pickEncoding("deflate")).toBe("identity")
  })

  test("etagMatches handles weak tags, comma lists, wildcards, and mismatches", () => {
    const tag = 'W/"h-abc123"'
    expect(etagMatches(tag, tag)).toBe(true)
    expect(etagMatches('"h-abc123"', tag)).toBe(true)
    expect(etagMatches('"other", W/"h-abc123"', tag)).toBe(true)
    expect(etagMatches("*", tag)).toBe(true)
    expect(etagMatches('"h-different"', tag)).toBe(false)
    expect(etagMatches(undefined, tag)).toBe(false)
  })
})

describe("http fast-path share HTML cache", () => {
  const sampleHtml = `<!doctype html><html><body><main>${"const x = 1;\n".repeat(80)}</main></body></html>`

  test("captures verified cacheable share responses and serves br, gzip, HEAD, and 304 without dispatching", () => {
    let dispatches = 0
    const runShare = (
      url: string,
      options: { method?: string; headers?: Record<string, string> } = {},
    ) => {
      const req = mockRequest(url, options)
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          markShareResponseCacheable({
            slug: "demo123",
            pasteId: "00000000-0000-0000-0000-000000000001",
            pasteExpiresAt: null,
            locale: "en",
            edgeCached: false,
          })
          res.setHeader("content-type", "text/html; charset=utf-8")
          res.setHeader("cache-control", "private, no-store")
          res.setHeader("x-frame-options", "DENY")
          res.write(sampleHtml)
          res.end()
          return true
        },
        { force: true },
      )
      return res
    }

    // Cold miss populates pre-compressed HTML cache.
    const miss = runShare("/demo123", { headers: { "accept-encoding": "br, gzip" } })
    expect(dispatches).toBe(1)
    expect(miss.statusCode).toBe(200)

    // Warm hit serves pre-compressed Brotli without invoking Next.js dispatch.
    const brHit = runShare("/demo123", { headers: { "accept-encoding": "br, gzip" } })
    expect(dispatches).toBe(1)
    expect(brHit.statusCode).toBe(200)
    expect(brHit.getHeader("content-encoding")).toBe("br")
    expect(brHit.getHeader("x-frame-options")).toBe("DENY")
    const etag = String(brHit.getHeader("etag"))
    expect(etag).toMatch(/^W\/"h-/)
    expect(brotliDecompressSync(brHit.bodyBuffer()).toString("utf8")).toBe(sampleHtml)

    // Gzip-only client gets pre-compressed gzip.
    const gzHit = runShare("/demo123", { headers: { "accept-encoding": "gzip" } })
    expect(dispatches).toBe(1)
    expect(gzHit.getHeader("content-encoding")).toBe("gzip")
    expect(gunzipSync(gzHit.bodyBuffer()).toString("utf8")).toBe(sampleHtml)

    // Conditional GET with matching ETag returns 304 and zero body bytes.
    const notModified = runShare("/demo123", {
      headers: { "accept-encoding": "br, gzip", "if-none-match": etag },
    })
    expect(dispatches).toBe(1)
    expect(notModified.statusCode).toBe(304)
    expect(notModified.bodyBuffer().byteLength).toBe(0)

    // HEAD hit returns headers and zero body bytes.
    const headHit = runShare("/demo123", {
      method: "HEAD",
      headers: { "accept-encoding": "br" },
    })
    expect(dispatches).toBe(1)
    expect(headHit.statusCode).toBe(200)
    expect(headHit.bodyBuffer().byteLength).toBe(0)
    expect(Number(headHit.getHeader("content-length"))).toBeGreaterThan(0)

    // Invalidation immediately evicts the cached HTML response.
    invalidatePasteReadCache(["demo123"])
    runShare("/demo123", { headers: { "accept-encoding": "br" } })
    expect(dispatches).toBe(2)
  })

  test("captures leading streamed chunks written before markShareResponseCacheable", () => {
    let dispatches = 0
    const run = () => {
      const req = mockRequest("/stream1", { headers: { "accept-encoding": "br" } })
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          res.setHeader("content-type", "text/html; charset=utf-8")
          res.write("<!doctype html><html><head><title>s</title></head>")
          markShareResponseCacheable({
            slug: "stream1",
            pasteId: "00000000-0000-0000-0000-000000000009",
            pasteExpiresAt: null,
            locale: "en",
            edgeCached: false,
          })
          res.end(`<body>${"const y = 2;\n".repeat(40)}</body></html>`)
          return true
        },
        { force: true },
      )
      return res
    }
    run()
    const hit = run()
    expect(dispatches).toBe(1)
    expect(brotliDecompressSync(hit.bodyBuffer()).toString("utf8")).toStartWith(
      "<!doctype html><html><head>",
    )
  })

  test("bypasses fast-path for personal cookies, router headers, markdown accepts, query strings, trailing slashes, and unverified responses", () => {
    let dispatches = 0
    const bypassCases: Array<[string, Record<string, string>]> = [
      ["/demo123", { cookie: "better-auth.session_token=secret" }],
      ["/demo123", { cookie: "sniptide_unlock_demo123=hash" }],
      ["/demo123", { rsc: "1" }],
      ["/demo123", { accept: "text/markdown" }],
      ["/demo123?tab=files", {}],
      ["/demo123/", {}],
      ["/dashboard", {}],
    ]
    for (const [url, headers] of bypassCases) {
      const before = dispatches
      const req = mockRequest(url, { headers })
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          res.end("ok")
          return true
        },
        { force: true },
      )
      expect(dispatches).toBe(before + 1)
    }

    // A response that never calls markShareResponseCacheable or sets Set-Cookie is never cached.
    for (let i = 0; i < 2; i++) {
      const req = mockRequest("/private1")
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          res.setHeader("content-type", "text/html")
          res.end(sampleHtml)
          return true
        },
        { force: true },
      )
    }
    expect(dispatches).toBe(bypassCases.length + 2)
  })

  test("serves pre-compressed raw hits with security headers, ETag, and 304", () => {
    const content = "export const retry = true;\n".repeat(40)
    setCachedRaw(
      "rawdemo",
      null,
      {
        id: "00000000-0000-0000-0000-000000000002",
        file: { name: "retry.ts", language: "typescript", content },
        pasteExpiresAt: null,
      },
      { force: true },
    )

    let dispatches = 0
    const req = mockRequest("/rawdemo/raw", {
      headers: { "accept-encoding": "br, gzip", "user-agent": "Mozilla/5.0" },
    })
    const res = new MockResponse()
    handleFastPathRequest(
      req,
      res as unknown as ServerResponse,
      () => {
        dispatches++
        return true
      },
      { force: true },
    )

    expect(dispatches).toBe(0)
    expect(res.statusCode).toBe(200)
    expect(res.getHeader("content-encoding")).toBe("br")
    expect(res.getHeader("x-content-type-options")).toBe("nosniff")
    expect(res.getHeader("x-frame-options")).toBe("DENY")
    expect(brotliDecompressSync(res.bodyBuffer()).toString("utf8")).toBe(content)

    const etag = String(res.getHeader("etag"))
    const req304 = mockRequest("/rawdemo/raw", {
      headers: { "accept-encoding": "br, gzip", "if-none-match": etag },
    })
    const res304 = new MockResponse()
    handleFastPathRequest(
      req304,
      res304 as unknown as ServerResponse,
      () => {
        dispatches++
        return true
      },
      { force: true },
    )
    expect(dispatches).toBe(0)
    expect(res304.statusCode).toBe(304)
    expect(res304.bodyBuffer().byteLength).toBe(0)
  })
})

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import { tmpdir } from "node:os"
import path from "node:path"
import { brotliDecompressSync, gunzipSync } from "node:zlib"

import { resetMeter } from "@/lib/api/meter"
import { clearOwnerApiCache, invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { clearTokenAuthCache, hashToken, tokenRequestLimit } from "@/lib/api/tokens"
import { PEER_ADDRESS_HEADER, recordPeerAddresses } from "@/lib/client-ip"
import {
  etagMatches,
  handleFastPathRequest,
  markShareResponseCacheable,
  pickEncoding,
} from "@/lib/http-fast-path"
import { markApiResponseCacheable } from "@/lib/http-fast-path-shared"
import { clearStaticAssetCache } from "@/lib/http-fast-path-static"
import {
  clearPasteReadCache,
  invalidatePasteReadCache,
  setCachedRaw,
} from "@/lib/pastes/read-cache"
import { resetRateLimitCache } from "@/lib/rate-limit"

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
  clearOwnerApiCache()
  clearTokenAuthCache()
  clearStaticAssetCache()
  resetMeter()
  resetRateLimitCache()
})

afterEach(() => {
  clearPasteReadCache()
  clearOwnerApiCache()
  clearTokenAuthCache()
  clearStaticAssetCache()
  resetMeter()
  resetRateLimitCache()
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

  test("caches /<slug>/embed separately from /<slug> and invalidates both together", () => {
    let dispatches = 0
    const run = (url: string, body: string, headers: Record<string, string> = {}) => {
      const req = mockRequest(url, { headers: { "accept-encoding": "br, gzip", ...headers } })
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          markShareResponseCacheable({
            slug: "emb123",
            pasteId: url.endsWith("/embed") ? "" : "00000000-0000-0000-0000-000000000003",
            pasteExpiresAt: null,
            locale: "en",
            edgeCached: false,
          })
          res.setHeader("content-type", "text/html; charset=utf-8")
          res.end(body)
          return true
        },
        { force: true },
      )
      return res
    }

    const shareHtml = `<!doctype html><html><body>share ${"x".repeat(400)}</body></html>`
    const embedHtml = `<!doctype html><html><body>embed ${"y".repeat(400)}</body></html>`
    run("/emb123", shareHtml)
    run("/emb123/embed", embedHtml)
    expect(dispatches).toBe(2)

    const shareHit = run("/emb123", shareHtml)
    const embedHit = run("/emb123/embed", embedHtml)
    expect(dispatches).toBe(2)
    expect(brotliDecompressSync(shareHit.bodyBuffer()).toString("utf8")).toBe(shareHtml)
    expect(brotliDecompressSync(embedHit.bodyBuffer()).toString("utf8")).toBe(embedHtml)

    const embed304 = run("/emb123/embed", embedHtml, {
      "if-none-match": String(embedHit.getHeader("etag")),
    })
    expect(embed304.statusCode).toBe(304)
    expect(embed304.bodyBuffer().byteLength).toBe(0)

    invalidatePasteReadCache(["emb123"])
    run("/emb123/embed", embedHtml)
    expect(dispatches).toBe(3)
  })
})

describe("http fast-path static asset cache", () => {
  test("serves pre-compressed Brotli/gzip immutable assets, supports 304 and HEAD, and rejects traversal", () => {
    const root = mkdtempSync(path.join(tmpdir(), "sniptide-static-"))
    try {
      mkdirSync(path.join(root, "chunks"), { recursive: true })
      const jsBody = `export const payload = "${"hello-sniptide-".repeat(60)}";\n`
      writeFileSync(path.join(root, "chunks", "app.js"), jsBody, "utf8")
      writeFileSync(path.join(root, "chunks", "secret.ts"), "export const secret = 1\n", "utf8")

      let dispatches = 0
      const runStatic = (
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
            res.statusCode = 404
            res.end("miss")
            return true
          },
          { force: true, staticRoot: root },
        )
        return res
      }

      const brRes = runStatic("/_next/static/chunks/app.js", {
        headers: { "accept-encoding": "br, gzip" },
      })
      expect(dispatches).toBe(0)
      expect(brRes.statusCode).toBe(200)
      expect(brRes.getHeader("content-encoding")).toBe("br")
      expect(brRes.getHeader("cache-control")).toBe("public, max-age=31536000, immutable")
      expect(brotliDecompressSync(brRes.bodyBuffer()).toString("utf8")).toBe(jsBody)

      const gzRes = runStatic("/_next/static/chunks/app.js", {
        headers: { "accept-encoding": "gzip" },
      })
      expect(dispatches).toBe(0)
      expect(gzRes.getHeader("content-encoding")).toBe("gzip")
      expect(gunzipSync(gzRes.bodyBuffer()).toString("utf8")).toBe(jsBody)

      const etag = String(brRes.getHeader("etag"))
      const condRes = runStatic("/_next/static/chunks/app.js", {
        headers: { "accept-encoding": "br", "if-none-match": etag },
      })
      expect(condRes.statusCode).toBe(304)
      expect(condRes.bodyBuffer().byteLength).toBe(0)

      const headRes = runStatic("/_next/static/chunks/app.js", {
        method: "HEAD",
        headers: { "accept-encoding": "br" },
      })
      expect(headRes.statusCode).toBe(200)
      expect(headRes.bodyBuffer().byteLength).toBe(0)
      expect(Number(headRes.getHeader("content-length"))).toBe(brRes.bodyBuffer().byteLength)

      // Path traversal and non-allowlisted extensions fall through without serving files.
      for (const badPath of [
        "/_next/static/../package.json",
        "/_next/static/%2e%2e/package.json",
        "/_next/static/chunks\\app.js",
        "/_next/static/chunks/secret.ts",
      ]) {
        const before = dispatches
        runStatic(badPath)
        expect(dispatches).toBe(before + 1)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("http fast-path token API read cache", () => {
  function seedWarmToken(rawToken: string, tokenId: string, userId: string, storedHits = 0) {
    const authGlobals = globalThis as typeof globalThis & {
      __sniptideTokenAuthCache?: Map<
        string,
        {
          owner: { tokenId: string; userId: string; scopes: Array<"read" | "write"> }
          tokenExpiresAt: number | null
          cachedUntil: number
          lastMarkedUsedAt: number
        }
      >
      __sniptideMeter?: {
        windows: Map<string, { stored: number; pending: number; resetsAt: number }>
      }
    }
    authGlobals.__sniptideTokenAuthCache ??= new Map()
    authGlobals.__sniptideTokenAuthCache.set(hashToken(rawToken), {
      owner: { tokenId, userId, scopes: ["read", "write"] },
      tokenExpiresAt: null,
      cachedUntil: Date.now() + 60_000,
      lastMarkedUsedAt: Date.now(),
    })
    const limit = tokenRequestLimit(tokenId)
    authGlobals.__sniptideMeter?.windows.set(limit.key, {
      stored: storedHits,
      pending: 0,
      resetsAt: Date.now() + 3_600_000,
    })
  }

  test("caches verified API reads per owner, serves br/gzip/304/HEAD with RateLimit headers, enforces 429, and isolates owners", () => {
    const tokenA = "snpt_aaaaaaaaaaaaaaaaaaaaaaaa"
    const tokenB = "snpt_bbbbbbbbbbbbbbbbbbbbbbbb"
    seedWarmToken(tokenA, "tok-a", "user-a", 0)
    seedWarmToken(tokenB, "tok-b", "user-b", 0)

    const payloadA = JSON.stringify({
      ok: true,
      owner: "user-a",
      pastes: Array.from({ length: 12 }, (_, i) => ({ id: `pa-${i}`, title: "alpha" })),
    })
    const payloadB = JSON.stringify({
      ok: true,
      owner: "user-b",
      pastes: [{ id: "pb-0", title: "beta" }],
    })

    let dispatches = 0
    const runApi = (
      url: string,
      token: string,
      ownerId: string,
      payload: string,
      options: { method?: string; headers?: Record<string, string> } = {},
    ) => {
      const req = mockRequest(url, {
        method: options.method,
        headers: {
          authorization: `Bearer ${token}`,
          "accept-encoding": "br, gzip",
          ...options.headers,
        },
      })
      const res = new MockResponse()
      handleFastPathRequest(
        req,
        res as unknown as ServerResponse,
        () => {
          dispatches++
          markApiResponseCacheable({ ownerId, earliestExpiresAt: null, readPasteIds: [] })
          res.setHeader("content-type", "application/json")
          res.end(payload)
          return true
        },
        { force: true },
      )
      return res
    }

    // Cold miss populates owner-a cache.
    const miss = runApi("/api/v1/pastes?limit=20", tokenA, "user-a", payloadA)
    expect(dispatches).toBe(1)
    expect(miss.statusCode).toBe(200)

    // Warm hit serves pre-compressed Brotli with RFC RateLimit headers and zero dispatches.
    const brHit = runApi("/api/v1/pastes?limit=20", tokenA, "user-a", payloadA)
    expect(dispatches).toBe(1)
    expect(brHit.statusCode).toBe(200)
    expect(brHit.getHeader("content-encoding")).toBe("br")
    expect(String(brHit.getHeader("ratelimit-policy"))).toContain("3600")
    expect(String(brHit.getHeader("ratelimit"))).toContain("r=3599")
    expect(brotliDecompressSync(brHit.bodyBuffer()).toString("utf8")).toBe(payloadA)

    // Conditional 304 returns zero body bytes.
    const etag = String(brHit.getHeader("etag"))
    expect(etag).toMatch(/^W\/"a-/)
    const cond = runApi("/api/v1/pastes?limit=20", tokenA, "user-a", payloadA, {
      headers: { "if-none-match": etag },
    })
    expect(dispatches).toBe(1)
    expect(cond.statusCode).toBe(304)
    expect(cond.bodyBuffer().byteLength).toBe(0)

    // Owner B with the exact same URL never sees Owner A's cached payload.
    const missB = runApi("/api/v1/pastes?limit=20", tokenB, "user-b", payloadB)
    expect(dispatches).toBe(2)
    expect(missB.bodyBuffer().toString("utf8")).toBe(payloadB)
    const hitB = runApi("/api/v1/pastes?limit=20", tokenB, "user-b", payloadB)
    expect(dispatches).toBe(2)
    expect(hitB.getHeader("content-encoding")).toBeUndefined()
    expect(hitB.bodyBuffer().toString("utf8")).toBe(payloadB)

    // Invalidating owner-a evicts only owner-a.
    invalidateOwnerApiCache("user-a")
    runApi("/api/v1/pastes?limit=20", tokenA, "user-a", payloadA)
    expect(dispatches).toBe(3)
    runApi("/api/v1/pastes?limit=20", tokenB, "user-b", payloadB)
    expect(dispatches).toBe(3)

    // Exhausted quota returns 429 from the fast-path without dispatching.
    const tokenExhausted = "snpt_cccccccccccccccccccccccc"
    seedWarmToken(tokenExhausted, "tok-c", "user-b", 3600)
    const throttled = runApi("/api/v1/pastes?limit=20", tokenExhausted, "user-b", payloadB)
    expect(dispatches).toBe(3)
    expect(throttled.statusCode).toBe(429)
    expect(Number(throttled.getHeader("retry-after"))).toBeGreaterThan(0)
  })

  test("coalesces concurrent API cache misses behind one leader render while metering each follower", () => {
    const tokenA = "snpt_dddddddddddddddddddddddd"
    const tokenExhausted = "snpt_eeeeeeeeeeeeeeeeeeeeeeee"
    seedWarmToken(tokenA, "tok-sf-a", "user-sf", 0)
    seedWarmToken(tokenExhausted, "tok-sf-b", "user-sf", 3600)

    const payload = JSON.stringify({
      ok: true,
      pastes: Array.from({ length: 12 }, (_, i) => ({ id: `sf-${i}`, title: "singleflight" })),
    })
    let dispatches = 0
    let finishLeader: (() => void) | null = null

    const leaderReq = mockRequest("/api/v1/pastes?limit=10", {
      headers: { authorization: `Bearer ${tokenA}`, "accept-encoding": "br, gzip" },
    })
    const leaderRes = new MockResponse()
    handleFastPathRequest(
      leaderReq,
      leaderRes as unknown as ServerResponse,
      () => {
        dispatches++
        markApiResponseCacheable({ ownerId: "user-sf", earliestExpiresAt: null, readPasteIds: [] })
        leaderRes.setHeader("content-type", "application/json")
        finishLeader = () => leaderRes.end(payload)
        return true
      },
      { force: true },
    )
    expect(dispatches).toBe(1)

    const followers = Array.from({ length: 5 }, (_, idx) => {
      const req = mockRequest("/api/v1/pastes?limit=10", {
        headers: {
          authorization: `Bearer ${idx === 4 ? tokenExhausted : tokenA}`,
          "accept-encoding": idx % 2 === 0 ? "br" : "gzip",
        },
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
      return res
    })
    expect(dispatches).toBe(1)

    ;(finishLeader as (() => void) | null)?.()
    expect(dispatches).toBe(1)
    for (let i = 0; i < 4; i++) {
      const res = followers[i]
      expect(res?.statusCode).toBe(200)
      const body =
        i % 2 === 0
          ? brotliDecompressSync(res?.bodyBuffer() ?? Buffer.alloc(0)).toString("utf8")
          : gunzipSync(res?.bodyBuffer() ?? Buffer.alloc(0)).toString("utf8")
      expect(body).toBe(payload)
    }
    expect(followers[4]?.statusCode).toBe(429)
  })
})

describe("http fast-path visitor IP preservation and share single-flight", () => {
  test("preserves x-sniptide-peer-address (CLIENT_IP_SOURCE=direct) and x-sniptide-client-ip/secret on raw cache hits", () => {
    recordPeerAddresses()
    const origSource = process.env.CLIENT_IP_SOURCE
    const origSecret = process.env.SHARE_PROXY_SECRET
    try {
      process.env.CLIENT_IP_SOURCE = "direct"
      delete process.env.SHARE_PROXY_SECRET

      setCachedRaw(
        "ipraw",
        null,
        {
          id: "00000000-0000-0000-0000-000000000010",
          file: { name: "a.txt", language: "text", content: "hello world" },
          pasteExpiresAt: null,
        },
        { force: true },
      )

      const hitRaw = (headers: Record<string, string>) => {
        const req = mockRequest("/ipraw/raw", { headers })
        const res = new MockResponse()
        handleFastPathRequest(req, res as unknown as ServerResponse, () => false, { force: true })
        return res.statusCode
      }

      // Direct mode: peer A hits 120/min limit on request 121; peer B keeps its own bucket.
      for (let i = 0; i < 120; i++) {
        expect(hitRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.10" })).toBe(200)
      }
      expect(hitRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.10" })).toBe(429)
      expect(hitRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.11" })).toBe(200)

      // Proxied mode (SHARE_PROXY_SECRET): two proxied visitors behind the same peer IP get
      // independent 120/min buckets instead of sharing one bucket.
      resetRateLimitCache()
      process.env.SHARE_PROXY_SECRET = "proxy-secret-value"
      const proxyA = {
        [PEER_ADDRESS_HEADER]: "10.0.0.5",
        "x-sniptide-proxy-secret": "proxy-secret-value",
        "x-sniptide-client-ip": "198.51.100.20",
      }
      const proxyB = {
        [PEER_ADDRESS_HEADER]: "10.0.0.5",
        "x-sniptide-proxy-secret": "proxy-secret-value",
        "x-sniptide-client-ip": "198.51.100.21",
      }
      for (let i = 0; i < 120; i++) {
        expect(hitRaw(proxyA)).toBe(200)
      }
      expect(hitRaw(proxyA)).toBe(429)
      expect(hitRaw(proxyB)).toBe(200)
    } finally {
      if (origSource === undefined) delete process.env.CLIENT_IP_SOURCE
      else process.env.CLIENT_IP_SOURCE = origSource
      if (origSecret === undefined) delete process.env.SHARE_PROXY_SECRET
      else process.env.SHARE_PROXY_SECRET = origSecret
    }
  })

  test("coalesces concurrent share HTML misses behind one leader and releases waiters on uncacheable responses", () => {
    const html = `<!doctype html><html><body>${"const sf = 1;\n".repeat(40)}</body></html>`
    let dispatches = 0
    let finishLeader: (() => void) | null = null

    const leaderReq = mockRequest("/coalesce1", { headers: { "accept-encoding": "br" } })
    const leaderRes = new MockResponse()
    handleFastPathRequest(
      leaderReq,
      leaderRes as unknown as ServerResponse,
      () => {
        dispatches++
        markShareResponseCacheable({
          slug: "coalesce1",
          pasteId: "00000000-0000-0000-0000-000000000011",
          pasteExpiresAt: null,
          locale: "en",
          edgeCached: false,
        })
        leaderRes.setHeader("content-type", "text/html; charset=utf-8")
        finishLeader = () => leaderRes.end(html)
        return true
      },
      { force: true },
    )
    expect(dispatches).toBe(1)

    const followers = [
      {
        req: mockRequest("/coalesce1", { headers: { "accept-encoding": "br" } }),
        res: new MockResponse(),
      },
      {
        req: mockRequest("/coalesce1", { headers: { "accept-encoding": "gzip" } }),
        res: new MockResponse(),
      },
      {
        req: mockRequest("/coalesce1", { method: "HEAD", headers: { "accept-encoding": "br" } }),
        res: new MockResponse(),
      },
    ]
    for (const f of followers) {
      handleFastPathRequest(
        f.req,
        f.res as unknown as ServerResponse,
        () => {
          dispatches++
          return true
        },
        { force: true },
      )
    }
    expect(dispatches).toBe(1)

    ;(finishLeader as (() => void) | null)?.()
    expect(dispatches).toBe(1)
    expect(
      brotliDecompressSync(followers[0]?.res.bodyBuffer() ?? Buffer.alloc(0)).toString("utf8"),
    ).toBe(html)
    expect(gunzipSync(followers[1]?.res.bodyBuffer() ?? Buffer.alloc(0)).toString("utf8")).toBe(
      html,
    )
    expect(followers[2]?.res.statusCode).toBe(200)
    expect(followers[2]?.res.bodyBuffer().byteLength).toBe(0)

    // Uncacheable leader (e.g. cold Suspense stream or password gate) releases waiting followers
    // to dispatch normally so no caller ever stalls.
    let uncachedDispatches = 0
    let finishUncached: (() => void) | null = null
    const uLeaderReq = mockRequest("/locked1")
    const uLeaderRes = new MockResponse()
    handleFastPathRequest(
      uLeaderReq,
      uLeaderRes as unknown as ServerResponse,
      () => {
        uncachedDispatches++
        uLeaderRes.setHeader("content-type", "text/html")
        finishUncached = () => uLeaderRes.end("<html>locked</html>")
        return true
      },
      { force: true },
    )
    const uFollowerRes = new MockResponse()
    handleFastPathRequest(
      mockRequest("/locked1"),
      uFollowerRes as unknown as ServerResponse,
      () => {
        uncachedDispatches++
        uFollowerRes.end("<html>locked-follower</html>")
        return true
      },
      { force: true },
    )
    expect(uncachedDispatches).toBe(1)
    ;(finishUncached as (() => void) | null)?.()
    expect(uncachedDispatches).toBe(2)
    expect(uFollowerRes.bodyBuffer().toString("utf8")).toBe("<html>locked-follower</html>")
  })
})

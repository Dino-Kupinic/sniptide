import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import type { IncomingMessage, ServerResponse } from "node:http"
import { brotliDecompressSync } from "node:zlib"

import { suspendAccount } from "@workspace/db/moderation"
import { paste, pasteEvent, pasteViewDay } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { flushBufferedOnShutdown } from "@/instrumentation-node"
import { beforeAccountDelete } from "@/lib/account-deletion"
import { resetMeter } from "@/lib/api/meter"
import { clearOwnerApiCache, getCachedApiResponse } from "@/lib/api/read-cache"
import {
  authenticate,
  authenticateCachedSync,
  clearTokenAuthCache,
  createToken,
  revokeToken,
} from "@/lib/api/tokens"
import { PEER_ADDRESS_HEADER, recordPeerAddresses } from "@/lib/client-ip"
import { getDb } from "@/lib/db"
import { handleFastPathRequest, markShareResponseCacheable } from "@/lib/http-fast-path"
import { markApiResponseCacheable, setProductionCachesForTest } from "@/lib/http-fast-path-shared"
import { startAuthRevocationListener } from "@/lib/live/changes"
import { readRawFile } from "@/lib/pastes/public-read"
import { clearPasteReadCache, getCachedHtmlResponse, getCachedRaw } from "@/lib/pastes/read-cache"
import { updatePaste } from "@/lib/pastes/store"
import { resetRateLimitCache } from "@/lib/rate-limit"

import { hasDatabase, resetDatabase, seedPaste, seedUser, signInAs } from "./harness"

const describeDb = hasDatabase ? describe : describe.skip

function mockRequest(
  url: string,
  headers: Record<string, string> = {},
  method = "GET",
): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage
  req.url = url
  req.method = method
  req.headers = { host: "sniptide.test", ...headers }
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

async function waitForCondition(check: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return true
    await Bun.sleep(20)
  }
  return check()
}

describeDb(
  "production fast-path caches, visitor resolution, revocation, and shutdown flush",
  () => {
    const origSource = process.env.CLIENT_IP_SOURCE
    const origSecret = process.env.SHARE_PROXY_SECRET

    beforeEach(async () => {
      await resetDatabase()
      setProductionCachesForTest(true)
      clearPasteReadCache()
      clearOwnerApiCache()
      clearTokenAuthCache()
      resetMeter()
      resetRateLimitCache()
      recordPeerAddresses()
      await seedUser("fp-owner")
    })

    afterEach(() => {
      setProductionCachesForTest(false)
      clearPasteReadCache()
      clearOwnerApiCache()
      clearTokenAuthCache()
      resetMeter()
      resetRateLimitCache()
      if (origSource === undefined) delete process.env.CLIENT_IP_SOURCE
      else process.env.CLIENT_IP_SOURCE = origSource
      if (origSecret === undefined) delete process.env.SHARE_PROXY_SECRET
      else process.env.SHARE_PROXY_SECRET = origSecret
    })

    afterAll(resetDatabase)

    test("raw cache hits enforce per-visitor rate limits and record distinct visitor hashes under direct and proxy modes", async () => {
      const created = await seedPaste({
        slug: "prod-raw",
        owner: "fp-owner",
        visibility: "public",
        content: "export const ok = 1\n",
        language: "typescript",
      })

      // Cold readRawFile populates the production raw read cache.
      const cold = await readRawFile("prod-raw", null, new Headers({ "user-agent": "curl/8.7.1" }))
      expect(cold.status).toBe("ok")
      expect(getCachedRaw("prod-raw", null)).not.toBeNull()

      process.env.CLIENT_IP_SOURCE = "direct"
      delete process.env.SHARE_PROXY_SECRET

      const runRaw = (headers: Record<string, string>) => {
        let dispatched = false
        const req = mockRequest("/prod-raw/raw", headers)
        const res = new MockResponse()
        handleFastPathRequest(req, res as unknown as ServerResponse, () => {
          dispatched = true
          return true
        })
        return { status: res.statusCode, dispatched }
      }

      const ua =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0"
      // Two different direct peers with identical User-Agent must be hashed distinctly and
      // rate-limited independently on cache hits.
      for (let i = 0; i < 120; i++) {
        const r = runRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.50", "user-agent": ua })
        expect(r.dispatched).toBe(false)
        expect(r.status).toBe(200)
      }
      expect(runRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.50", "user-agent": ua }).status).toBe(429)
      expect(runRaw({ [PEER_ADDRESS_HEADER]: "203.0.113.51", "user-agent": ua }).status).toBe(200)

      // Proxied requests with SHARE_PROXY_SECRET resolve distinct client IPs behind one peer IP.
      process.env.SHARE_PROXY_SECRET = "shared-proxy-secret"
      expect(
        runRaw({
          [PEER_ADDRESS_HEADER]: "10.0.0.9",
          "x-sniptide-proxy-secret": "shared-proxy-secret",
          "x-sniptide-client-ip": "198.51.100.70",
          "user-agent": ua,
        }).status,
      ).toBe(200)
      expect(
        runRaw({
          [PEER_ADDRESS_HEADER]: "10.0.0.9",
          "x-sniptide-proxy-secret": "shared-proxy-secret",
          "x-sniptide-client-ip": "198.51.100.71",
          "user-agent": ua,
        }).status,
      ).toBe(200)

      // Allow fire-and-forget recordPasteEvent promises to enqueue, then flush via shutdown hook.
      await Bun.sleep(50)
      await flushBufferedOnShutdown()

      const events = await getDb()
        .select({ visitor: pasteEvent.visitor, kind: pasteEvent.kind })
        .from(pasteEvent)
        .where(eq(pasteEvent.pasteId, created.id))
      const distinctVisitors = new Set(events.map((e) => e.visitor))
      // At least 4 distinct visitor hashes (2 direct peers + 2 proxied IPs, all with identical UA).
      expect(distinctVisitors.size).toBeGreaterThanOrEqual(4)
    })

    test("buffered fast-path visits and events persist cleanly on flushBufferedOnShutdown", async () => {
      const created = await seedPaste({
        slug: "shutdown-view",
        owner: "fp-owner",
        visibility: "public",
        content: "const a = 1\n",
        language: "typescript",
      })
      const html = `<!doctype html><html><body>${"hello ".repeat(80)}</body></html>`

      const missRes = new MockResponse()
      handleFastPathRequest(
        mockRequest("/shutdown-view", { "accept-encoding": "br" }),
        missRes as unknown as ServerResponse,
        () => {
          markShareResponseCacheable({
            slug: "shutdown-view",
            pasteId: created.id,
            pasteExpiresAt: null,
            locale: "en",
            edgeCached: false,
          })
          missRes.setHeader("content-type", "text/html; charset=utf-8")
          missRes.end(html)
          return true
        },
      )

      const humanUa =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0"
      for (let i = 0; i < 3; i++) {
        const hitRes = new MockResponse()
        handleFastPathRequest(
          mockRequest("/shutdown-view", {
            "accept-encoding": "br",
            "user-agent": humanUa,
            [PEER_ADDRESS_HEADER]: `203.0.113.${60 + i}`,
          }),
          hitRes as unknown as ServerResponse,
          () => false,
        )
        expect(hitRes.statusCode).toBe(200)
        expect(brotliDecompressSync(hitRes.bodyBuffer()).toString("utf8")).toBe(html)
      }

      await Bun.sleep(50)
      await flushBufferedOnShutdown()

      const [pasteRow] = await getDb()
        .select({ views: paste.views })
        .from(paste)
        .where(eq(paste.id, created.id))
      expect(pasteRow?.views).toBe(3)

      const dayRows = await getDb()
        .select({ views: pasteViewDay.views })
        .from(pasteViewDay)
        .where(eq(pasteViewDay.pasteId, created.id))
      expect(dayRows.reduce((sum, r) => sum + r.views, 0)).toBe(3)

      const eventRows = await getDb()
        .select({ visitor: pasteEvent.visitor })
        .from(pasteEvent)
        .where(eq(pasteEvent.pasteId, created.id))
      expect(eventRows.length).toBe(3)
      expect(new Set(eventRows.map((r) => r.visitor)).size).toBe(3)
    })

    test("revoking a token, suspending an account, or deleting an account immediately evicts token and API read caches", async () => {
      await startAuthRevocationListener()

      const t1 = await createToken("fp-owner", { name: "Revoke Test", write: true, expiry: "30d" })
      if (!t1.ok) throw new Error(t1.error)
      const authHeader1 = `Bearer ${t1.token}`
      const owner1 = await authenticate(
        new Request("http://sniptide.test/api/v1/pastes", {
          headers: { authorization: authHeader1 },
        }),
      )
      expect(owner1?.userId).toBe("fp-owner")
      expect(authenticateCachedSync(authHeader1)?.tokenId).toBe(t1.summary.id)

      const apiRes = new MockResponse()
      handleFastPathRequest(
        mockRequest("/api/v1/pastes", { authorization: authHeader1 }),
        apiRes as unknown as ServerResponse,
        () => {
          markApiResponseCacheable({
            ownerId: "fp-owner",
            earliestExpiresAt: null,
            readPasteIds: [],
          })
          apiRes.setHeader("content-type", "application/json")
          apiRes.end(JSON.stringify({ ok: true, pastes: [] }))
          return true
        },
      )
      expect(
        getCachedApiResponse("fp-owner", "https://sniptide.test\0/api/v1/pastes"),
      ).not.toBeNull()

      expect(await revokeToken("fp-owner", t1.summary.id)).toBe(true)
      expect(authenticateCachedSync(authHeader1)).toBeNull()
      expect(getCachedApiResponse("fp-owner", "https://sniptide.test\0/api/v1/pastes")).toBeNull()
      expect(
        await authenticate(
          new Request("http://sniptide.test/api/v1/pastes", {
            headers: { authorization: authHeader1 },
          }),
        ),
      ).toBeNull()

      const t2 = await createToken("fp-owner", { name: "Suspend Test", write: true, expiry: "30d" })
      if (!t2.ok) throw new Error(t2.error)
      const authHeader2 = `Bearer ${t2.token}`
      expect(
        (
          await authenticate(
            new Request("http://sniptide.test/api/v1/pastes", {
              headers: { authorization: authHeader2 },
            }),
          )
        )?.userId,
      ).toBe("fp-owner")
      expect(authenticateCachedSync(authHeader2)?.tokenId).toBe(t2.summary.id)

      await suspendAccount(
        getDb(),
        {
          userId: "fp-owner",
          caseReference: crypto.randomUUID(),
        },
        "admin@sniptide.test",
      )

      const evicted = await waitForCondition(() => authenticateCachedSync(authHeader2) === null)
      expect(evicted).toBe(true)
      expect(
        await authenticate(
          new Request("http://sniptide.test/api/v1/pastes", {
            headers: { authorization: authHeader2 },
          }),
        ),
      ).toBeNull()

      await seedUser("fp-delete-user")
      const t3 = await createToken("fp-delete-user", {
        name: "Delete Test",
        write: false,
        expiry: "30d",
      })
      if (!t3.ok) throw new Error(t3.error)
      const authHeader3 = `Bearer ${t3.token}`
      expect(
        (
          await authenticate(
            new Request("http://sniptide.test/api/v1/pastes", {
              headers: { authorization: authHeader3 },
            }),
          )
        )?.userId,
      ).toBe("fp-delete-user")
      expect(authenticateCachedSync(authHeader3)).not.toBeNull()
      await beforeAccountDelete({ id: "fp-delete-user", email: "fp-delete-user@example.com" })
      expect(authenticateCachedSync(authHeader3)).toBeNull()
    })

    test("updating a paste through updatePaste immediately invalidates cached raw and HTML responses", async () => {
      const created = await seedPaste({
        slug: "edit-inval",
        owner: "fp-owner",
        visibility: "public",
        content: "const v = 1\n",
        language: "typescript",
      })
      await readRawFile("edit-inval", null, new Headers({ "user-agent": "curl/8.7.1" }))
      expect(getCachedRaw("edit-inval", null)?.file.content).toBe("const v = 1\n")

      const missRes = new MockResponse()
      handleFastPathRequest(
        mockRequest("/edit-inval", { "accept-encoding": "br" }),
        missRes as unknown as ServerResponse,
        () => {
          markShareResponseCacheable({
            slug: "edit-inval",
            pasteId: created.id,
            pasteExpiresAt: null,
            locale: "en",
            edgeCached: false,
          })
          missRes.setHeader("content-type", "text/html; charset=utf-8")
          missRes.end(`<!doctype html><html><body>${"v1 ".repeat(100)}</body></html>`)
          return true
        },
      )
      expect(getCachedHtmlResponse("edit-inval", "s:en:0:sniptide.test")).not.toBeNull()

      signInAs("fp-owner")
      await updatePaste(
        "edit-inval",
        {
          title: "Updated",
          description: "",
          files: [{ name: "a.ts", language: "typescript", content: "const v = 2\n" }],
          visibility: "public",
          expiry: "never",
          slug: "edit-inval",
          collection: null,
          password: null,
          burnAfterRead: false,
        },
        "Edit",
      )

      expect(getCachedRaw("edit-inval", null)).toBeNull()
      expect(getCachedHtmlResponse("edit-inval", "s:en:0:sniptide.test")).toBeNull()
    })
  },
)

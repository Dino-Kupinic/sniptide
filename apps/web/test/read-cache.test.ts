import { beforeEach, expect, test } from "bun:test"

import {
  clearOwnerApiCache,
  getCachedApiResponse,
  invalidateOwnerApiCache,
  setCachedApiResponse,
} from "@/lib/api/read-cache"
import {
  clearPasteReadCache,
  getCachedHtmlResponse,
  getCachedPreview,
  getCachedRaw,
  getCachedSharedSnapshot,
  invalidatePasteReadCache,
  setCachedHtmlResponse,
  setCachedPreview,
  setCachedRaw,
  setCachedSharedSnapshot,
} from "@/lib/pastes/read-cache"

beforeEach(() => {
  clearPasteReadCache()
  clearOwnerApiCache()
})

test("raw cache caches per file, respects TTL and paste expiry, and invalidates all files for a slug", () => {
  const now = 1_000_000
  const fileA = { name: "a.ts", language: "typescript", content: "const a = 1" }
  const fileB = { name: "b.ts", language: "typescript", content: "const b = 2" }

  setCachedRaw("abc", null, { id: "p1", file: fileA, pasteExpiresAt: null }, { now, force: true })
  setCachedRaw(
    "abc",
    "b.ts",
    { id: "p1", file: fileB, pasteExpiresAt: now + 2_000 },
    { now, force: true },
  )

  expect(getCachedRaw("abc", null, { now: now + 4_999, force: true })?.file).toEqual(fileA)
  expect(getCachedRaw("abc", null, { now: now + 5_000, force: true })).toBeNull()
  expect(getCachedRaw("abc", "b.ts", { now: now + 1_999, force: true })?.file).toEqual(fileB)
  expect(getCachedRaw("abc", "b.ts", { now: now + 2_000, force: true })).toBeNull()

  setCachedRaw("abc", null, { id: "p1", file: fileA, pasteExpiresAt: null }, { now, force: true })
  setCachedRaw("abc", "b.ts", { id: "p1", file: fileB, pasteExpiresAt: null }, { now, force: true })
  invalidatePasteReadCache(["abc"])
  expect(getCachedRaw("abc", null, { now: now + 10, force: true })).toBeNull()
  expect(getCachedRaw("abc", "b.ts", { now: now + 10, force: true })).toBeNull()
})

test("read cache skips oversized pastes and evicts the least recently used slug", () => {
  const now = 2_000_000
  const huge = { name: "big.txt", language: "text", content: "x".repeat(70 * 1024) }
  setCachedRaw("huge", null, { id: "p0", file: huge, pasteExpiresAt: null }, { now, force: true })
  expect(getCachedRaw("huge", null, { now: now + 10, force: true })).toBeNull()

  for (let i = 0; i < 513; i++) {
    setCachedRaw(
      `slug-${i}`,
      null,
      {
        id: `p-${i}`,
        file: { name: "a.txt", language: "text", content: `v${i}` },
        pasteExpiresAt: null,
      },
      { now, force: true },
    )
  }
  expect(getCachedRaw("slug-0", null, { now: now + 10, force: true })).toBeNull()
  expect(getCachedRaw("slug-512", null, { now: now + 10, force: true })?.file.content).toBe("v512")
})

test("shared snapshot cache returns cached snapshots until TTL or invalidation", () => {
  const now = 3_000_000
  const snapshot = {
    id: "p1",
    slug: "pub",
    ownerId: "u1",
    title: "Demo",
    visibility: "public" as const,
    passwordHash: null,
    burnAfterRead: false as const,
    allowRaw: true,
    encryptionKeyId: null,
    updatedAt: new Date(now),
    expiresAt: null,
    deletedAt: null,
    burnedAt: null,
    views: 3,
    authorId: "u1",
    authorName: "Ada",
    authorUsername: "ada",
    authorDisplayUsername: "ada",
    authorImage: null,
    authorCreatedAt: new Date(now),
    shared: false as const,
    files: [{ name: "a.ts", language: "typescript", content: "export const x = 1" }],
  }
  setCachedSharedSnapshot("pub", snapshot, { now, force: true })
  expect(getCachedSharedSnapshot("pub", { now: now + 1_000, force: true })?.title).toBe("Demo")
  invalidatePasteReadCache(["pub"])
  expect(getCachedSharedSnapshot("pub", { now: now + 1_000, force: true })).toBeNull()
})

test("raw cache ignores unmatched fallback filenames and caps entries per slug", () => {
  const now = 4_000_000
  const fallback = { name: "a.ts", language: "typescript", content: "export const a = 1" }
  setCachedRaw(
    "multi",
    "does-not-exist.ts",
    { id: "p1", file: fallback, pasteExpiresAt: null },
    { now, force: true },
  )
  expect(getCachedRaw("multi", "does-not-exist.ts", { now: now + 10, force: true })).toBeNull()

  for (let i = 0; i < 33; i++) {
    const name = `file-${i}.txt`
    setCachedRaw(
      "multi",
      name,
      { id: "p1", file: { name, language: "text", content: `c${i}` }, pasteExpiresAt: null },
      { now, force: true },
    )
  }
  expect(getCachedRaw("multi", "file-0.txt", { now: now + 10, force: true })).toBeNull()
  expect(getCachedRaw("multi", "file-32.txt", { now: now + 10, force: true })?.file.content).toBe(
    "c32",
  )
})

test("html response cache pre-compresses br/gzip, computes headers, respects expiry, and evicts on invalidation", () => {
  const now = 5_000_000
  const rawBuf = Buffer.from(
    `<!doctype html><html><body>${"hello world ".repeat(100)}</body></html>`,
  )
  setCachedHtmlResponse(
    "page1",
    "en:0:sniptide.test",
    {
      pasteId: "p1",
      pasteExpiresAt: now + 1_500,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
      rawBuf,
    },
    { now, force: true },
  )

  const hit = getCachedHtmlResponse("page1", "en:0:sniptide.test", {
    now: now + 1_000,
    force: true,
  })
  expect(hit).not.toBeNull()
  expect(hit?.brBuf).not.toBeNull()
  expect(hit?.gzipBuf).not.toBeNull()
  expect(hit?.brBuf?.byteLength).toBeLessThan(rawBuf.byteLength)
  expect(hit?.brHeaders?.["content-encoding"]).toBe("br")
  expect(hit?.notModifiedHeaders.etag).toBe(hit?.etag)

  // Clamped to paste expiry (1500ms < 5000ms TTL).
  expect(
    getCachedHtmlResponse("page1", "en:0:sniptide.test", { now: now + 1_500, force: true }),
  ).toBeNull()

  // Oversized (>512 KiB) HTML entries are skipped.
  setCachedHtmlResponse(
    "huge-html",
    "en:0:sniptide.test",
    {
      pasteId: "p2",
      pasteExpiresAt: null,
      headers: { "content-type": "text/html" },
      rawBuf: Buffer.alloc(600 * 1024, 65),
    },
    { now, force: true },
  )
  expect(
    getCachedHtmlResponse("huge-html", "en:0:sniptide.test", { now: now + 10, force: true }),
  ).toBeNull()

  // Unified invalidation clears HTML entries too.
  setCachedHtmlResponse(
    "page2",
    "en:0:sniptide.test",
    { pasteId: "p3", pasteExpiresAt: null, headers: {}, rawBuf },
    { now, force: true },
  )
  invalidatePasteReadCache(["page2"])
  expect(
    getCachedHtmlResponse("page2", "en:0:sniptide.test", { now: now + 10, force: true }),
  ).toBeNull()
})

test("preview cache enforces TTL, byte cap, and slug invalidation", () => {
  const now = 6_000_000
  const png = new Uint8Array(1024).fill(7)
  setCachedPreview("prev1", png, 'W/"p-1"', { now, force: true })
  expect(getCachedPreview("prev1", { now: now + 4_999, force: true })?.etag).toBe('W/"p-1"')
  expect(getCachedPreview("prev1", { now: now + 5_000, force: true })).toBeNull()

  setCachedPreview("prev2", png, 'W/"p-2"', { now, force: true })
  invalidatePasteReadCache(["prev2"])
  expect(getCachedPreview("prev2", { now: now + 10, force: true })).toBeNull()

  // Evicts oldest entries once total bytes exceed the 8 MiB ceiling.
  const largePng = new Uint8Array(3 * 1024 * 1024)
  setCachedPreview("p-a", largePng, 'W/"p-a"', { now, force: true })
  setCachedPreview("p-b", largePng, 'W/"p-b"', { now, force: true })
  setCachedPreview("p-c", largePng, 'W/"p-c"', { now, force: true })
  expect(getCachedPreview("p-a", { now: now + 10, force: true })).toBeNull()
  expect(getCachedPreview("p-b", { now: now + 10, force: true })).not.toBeNull()
  expect(getCachedPreview("p-c", { now: now + 10, force: true })).not.toBeNull()
})

test("api read cache isolates owners, clamps expiry, pre-compresses, and evicts on owner invalidation", () => {
  const now = 7_000_000
  const body = Buffer.from(JSON.stringify({ ok: true, items: Array(40).fill({ slug: "demo" }) }))
  setCachedApiResponse(
    "owner-a",
    "/api/v1/pastes",
    { rawBuf: body, earliestExpiresAt: now + 1_200, readPasteIds: ["p1"] },
    { now, force: true },
  )
  setCachedApiResponse(
    "owner-b",
    "/api/v1/pastes",
    { rawBuf: body, earliestExpiresAt: null, readPasteIds: [] },
    { now, force: true },
  )

  const hitA = getCachedApiResponse("owner-a", "/api/v1/pastes", { now: now + 1_000, force: true })
  expect(hitA?.ownerId).toBe("owner-a")
  expect(hitA?.brBuf).not.toBeNull()
  expect(hitA?.etag).toMatch(/^W\/"a-/)
  expect(
    getCachedApiResponse("owner-a", "/api/v1/pastes", { now: now + 1_200, force: true }),
  ).toBeNull()

  // Invalidating owner-a leaves owner-b intact.
  setCachedApiResponse(
    "owner-a",
    "/api/v1/pastes",
    { rawBuf: body, earliestExpiresAt: null, readPasteIds: [] },
    { now, force: true },
  )
  invalidateOwnerApiCache("owner-a")
  expect(
    getCachedApiResponse("owner-a", "/api/v1/pastes", { now: now + 10, force: true }),
  ).toBeNull()
  expect(
    getCachedApiResponse("owner-b", "/api/v1/pastes", { now: now + 10, force: true }),
  ).not.toBeNull()
})

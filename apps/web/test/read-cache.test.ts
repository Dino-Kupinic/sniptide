import { beforeEach, expect, test } from "bun:test"
import {
  clearPasteReadCache,
  getCachedRaw,
  getCachedSharedSnapshot,
  invalidatePasteReadCache,
  setCachedRaw,
  setCachedSharedSnapshot,
} from "@/lib/pastes/read-cache"

beforeEach(() => {
  clearPasteReadCache()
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

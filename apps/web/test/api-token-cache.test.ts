import { afterAll, beforeEach, describe, expect, test } from "bun:test"

import { apiToken } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import {
  authenticate,
  clearTokenAuthCache,
  createToken,
  invalidateTokenAuthCache,
  revokeToken,
} from "@/lib/api/tokens"
import { getDb } from "@/lib/db"

import { hasDatabase, resetDatabase, seedUser } from "./harness"

const describeDb = hasDatabase ? describe : describe.skip

describeDb("token auth cache", () => {
  afterAll(async () => {
    clearTokenAuthCache()
    await resetDatabase()
  })

  beforeEach(async () => {
    clearTokenAuthCache()
    await resetDatabase()
    await seedUser("ada")
  })

  test("caches valid tokens and invalidates immediately on revoke or owner eviction", async () => {
    const created = await createToken("ada", { name: "cached", write: true, expiry: "never" })
    if (!created.ok) throw new Error(created.error)
    const req = () =>
      new Request("http://localhost/api/v1/me", {
        headers: { authorization: `Bearer ${created.token}` },
      })

    const first = await authenticate(req(), { useCache: true })
    expect(first?.userId).toBe("ada")
    expect(first?.scopes).toEqual(["read", "write"])

    // Second call hits the in-process cache without requiring another DB lookup.
    const second = await authenticate(req(), { useCache: true })
    expect(second).toEqual(first)

    // Revoking evicts immediately so the next call returns null.
    expect(await revokeToken("ada", created.summary.id)).toBe(true)
    expect(await authenticate(req(), { useCache: true })).toBeNull()

    // Owner-level invalidation clears all cached tokens for that user.
    const next = await createToken("ada", { name: "cached-2", write: false, expiry: "never" })
    if (!next.ok) throw new Error(next.error)
    const req2 = () =>
      new Request("http://localhost/api/v1/me", {
        headers: { authorization: `Bearer ${next.token}` },
      })
    expect((await authenticate(req2(), { useCache: true }))?.userId).toBe("ada")
    await getDb().delete(apiToken).where(eq(apiToken.id, next.summary.id))
    invalidateTokenAuthCache({ ownerId: "ada" })
    expect(await authenticate(req2(), { useCache: true })).toBeNull()
  })
})

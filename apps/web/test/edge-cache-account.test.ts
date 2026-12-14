import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"

import { createAuth } from "@workspace/auth"

import { beforeAccountDelete } from "@/lib/account-deletion"
import { getDb } from "@/lib/db"

import { hasDatabase, pasteRow, resetDatabase, seedPaste, seedUser } from "./harness"

const describeDb = hasDatabase ? describe : describe.skip

const settings = {
  EDGE_CACHE_TTL: "300",
  CLOUDFLARE_ZONE_ID: "zone123",
  CLOUDFLARE_API_TOKEN: "token456",
  SHARE_URL: "https://sniptide.test",
}

describeDb("edge cache on account deletion", () => {
  const realFetch = globalThis.fetch
  const saved = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]))
  let purged: string[] = []

  beforeEach(async () => {
    await resetDatabase()
    Object.assign(process.env, settings)
    purged = []
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).startsWith("https://api.cloudflare.com/")) {
        purged.push(...(JSON.parse(String(init?.body)) as { files: string[] }).files)
        return new Response("{}")
      }
      return realFetch(url, init)
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  afterAll(resetDatabase)

  test("deleting an account purges the cached views of its live pastes", async () => {
    await seedUser("ada")
    await seedUser("grace")
    await seedPaste({ slug: "adaLive1", owner: "ada", visibility: "public" })
    await seedPaste({ slug: "adaTrash", owner: "ada", deletedAt: new Date() })
    await seedPaste({ slug: "graceOne", owner: "grace", visibility: "public" })

    const auth = createAuth({
      db: getDb(),
      secret: "test-secret-that-is-long-enough-for-better-auth",
      baseURL: "http://localhost:3000",
      rateLimitEnabled: false,
      beforeUserDelete: beforeAccountDelete,
    })
    await (await auth.$context).internalAdapter.deleteUser("ada")
    await new Promise((resolve) => setTimeout(resolve, 1_500))

    expect(await pasteRow("adaLive1")).toBeUndefined()
    expect(purged).toContain("https://sniptide.test/adaLive1")
    expect(purged).toContain("https://sniptide.test/adaLive1/raw")
    expect(purged.some((url) => url.includes("adaTrash"))).toBe(false)
    expect(purged.some((url) => url.includes("graceOne"))).toBe(false)
  })
})

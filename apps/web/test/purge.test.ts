import { afterAll, beforeEach, describe, expect, test } from "bun:test"

import {
  authRateLimit,
  paste,
  pasteBreakdownDay,
  pasteFile,
  pasteStatsDay,
  rateLimit,
} from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { purgeStaleData } from "@/lib/pastes/purge"

import { hasDatabase, pasteRow, resetDatabase, seedPaste, seedUser } from "./harness"

const DAY = 86_400_000
const describeDb = hasDatabase ? describe : describe.skip

function daysAgo(days: number) {
  return new Date(Date.now() - days * DAY)
}

describeDb("purge", () => {
  afterAll(resetDatabase)
  beforeEach(async () => {
    await resetDatabase()
    await seedUser("owner")
  })

  test("deletes pastes trashed or burned over 30 days ago, for every owner", async () => {
    await seedUser("other")
    const { id } = await seedPaste({ slug: "old-trash", owner: "owner", burnAfterRead: true })
    await seedPaste({ slug: "other-trash", owner: "other" })
    await seedPaste({ slug: "new-trash", owner: "owner" })
    await seedPaste({ slug: "live", owner: "owner" })
    const db = getDb()
    await db
      .update(paste)
      .set({ deletedAt: daysAgo(31) })
      .where(eq(paste.slug, "old-trash"))
    await db
      .update(paste)
      .set({ deletedAt: daysAgo(40) })
      .where(eq(paste.slug, "other-trash"))
    await db
      .update(paste)
      .set({ deletedAt: daysAgo(29) })
      .where(eq(paste.slug, "new-trash"))

    expect(await purgeStaleData()).toEqual({ trashed: 2, expired: 0 })
    expect(await pasteRow("old-trash")).toBeUndefined()
    expect(await pasteRow("other-trash")).toBeUndefined()
    expect(await pasteRow("new-trash")).toBeDefined()
    expect(await pasteRow("live")).toBeDefined()
    expect(await db.select().from(pasteFile).where(eq(pasteFile.pasteId, id))).toEqual([])
  })

  test("deletes pastes expired over 30 days ago", async () => {
    await seedPaste({ slug: "long-gone", owner: "owner", expiresAt: daysAgo(31) })
    await seedPaste({ slug: "just-expired", owner: "owner", expiresAt: daysAgo(1) })
    await seedPaste({ slug: "future", owner: "owner", expiresAt: new Date(Date.now() + DAY) })

    expect(await purgeStaleData()).toEqual({ trashed: 0, expired: 1 })
    expect(await pasteRow("long-gone")).toBeUndefined()
    expect(await pasteRow("just-expired")).toBeDefined()
    expect(await pasteRow("future")).toBeDefined()
  })

  test("keeps an expired paste for its full 30 days in the trash", async () => {
    await seedPaste({ slug: "trashed-late", owner: "owner", expiresAt: daysAgo(40) })
    await seedPaste({ slug: "trashed-long-ago", owner: "owner", expiresAt: daysAgo(40) })
    const db = getDb()
    await db
      .update(paste)
      .set({ deletedAt: daysAgo(5) })
      .where(eq(paste.slug, "trashed-late"))
    await db
      .update(paste)
      .set({ deletedAt: daysAgo(31) })
      .where(eq(paste.slug, "trashed-long-ago"))

    expect(await purgeStaleData()).toEqual({ trashed: 1, expired: 0 })
    expect(await pasteRow("trashed-late")).toBeDefined()
    expect(await pasteRow("trashed-long-ago")).toBeUndefined()
  })

  test("clears rate limit counters older than a day", async () => {
    const db = getDb()
    await db.insert(rateLimit).values([
      { key: "old", count: 3, windowStart: daysAgo(2) },
      { key: "new", count: 3 },
    ])
    await db.insert(authRateLimit).values([
      { id: "a", key: "old", count: 1, lastRequest: Date.now() - 2 * DAY },
      { id: "b", key: "new", count: 1, lastRequest: Date.now() },
    ])

    await purgeStaleData()
    expect((await db.select().from(rateLimit)).map((row) => row.key)).toEqual(["new"])
    expect((await db.select().from(authRateLimit)).map((row) => row.key)).toEqual(["new"])
  })

  test("keeps 180 days of analytics rollups and drops the rest", async () => {
    const { id } = await seedPaste({ slug: "stats", owner: "owner" })
    const today = Math.floor(Date.now() / DAY)
    const db = getDb()
    await db.insert(pasteStatsDay).values([
      { pasteId: id, day: today - 200, views: 1 },
      { pasteId: id, day: today - 179, views: 1 },
    ])
    await db.insert(pasteBreakdownDay).values([
      { pasteId: id, day: today - 200, dimension: "country", key: "AT", hits: 1 },
      { pasteId: id, day: today - 179, dimension: "country", key: "AT", hits: 1 },
    ])

    await purgeStaleData()
    expect((await db.select().from(pasteStatsDay)).map((row) => row.day)).toEqual([today - 179])
    expect((await db.select().from(pasteBreakdownDay)).map((row) => row.day)).toEqual([today - 179])
  })
})

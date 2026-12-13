import path from "node:path"

import { migrateDb } from "@workspace/db/migrate"
import {
  abuseReport,
  abuseReviewEvent,
  accountActivityDay,
  analyticsRollup,
  analyticsSalt,
  authRateLimit,
  broadcast,
  collection,
  instanceActivity,
  moderationEvent,
  paste,
  pasteFile,
  pasteStar,
  pasteViewDay,
  rateLimit,
  safetyEvent,
  user,
} from "@workspace/db/schema"
import { eq, sql } from "drizzle-orm"

import { resetMeter } from "@/lib/api/meter"
import { getDb } from "@/lib/db"
import { flushAccountReads } from "@/lib/instance-activity"
import { flushPasteEvents } from "@/lib/pastes/events"
import { hashPassword } from "@/lib/pastes/passwords"
import { clearPasteReadCache } from "@/lib/pastes/read-cache"
import type { Visibility } from "@/lib/pastes/types"
import { unlockCookieName, unlockToken } from "@/lib/pastes/unlock"
import { resetRateLimitCache } from "@/lib/rate-limit"

import { validateTestDatabaseUrl } from "./database-url"
import { request } from "./request"

// Tests run the store against a real Postgres (TEST_DATABASE_URL), because the rules they check
// live in SQL: who can read a row, and which of several concurrent readers gets it. Only the
// session and the request cookies are faked. Start a database with `docker compose up -d db`,
// create a `sniptide_test` database in it, then
//   TEST_DATABASE_URL=postgres://sniptide:sniptide@localhost:5432/sniptide_test bun run test

export const testDatabaseUrl = process.env.TEST_DATABASE_URL
  ? validateTestDatabaseUrl(process.env.TEST_DATABASE_URL)
  : undefined
export const hasDatabase = Boolean(testDatabaseUrl)

if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl

export { request }

export function signInAs(id: string | null, username: string | null = null) {
  request.viewer = id
  request.username = username
}

export async function migrate() {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for database setup.")
  await migrateDb(getDb(), path.join(import.meta.dir, "../../../packages/db/migrations"))
}

export async function resetDatabase() {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required for database cleanup.")
  // Everything else cascades from the accounts.
  await getDb().delete(abuseReviewEvent)
  await getDb().delete(abuseReport)
  await getDb().delete(moderationEvent)
  await getDb().update(paste).set({ legalHoldCase: null, legalHoldAt: null })
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('sniptide.safety_event_purge', 'on', true)`)
    await tx.delete(safetyEvent)
  })
  await flushAccountReads()
  await flushPasteEvents()
  await getDb().delete(accountActivityDay)
  await getDb()
    .update(instanceActivity)
    .set({
      activationDay: null,
      tracking: false,
      observedSinceDay: Math.floor(Date.now() / 86400000),
    })
  await getDb().delete(user)
  // Product updates outlive the account that wrote them.
  await getDb().delete(broadcast)
  await getDb().delete(rateLimit)
  await getDb().delete(authRateLimit)
  // The rollup state and salts belong to no account. With no state every day is read from the hits.
  await getDb().delete(analyticsRollup)
  await getDb().delete(analyticsSalt)
  resetMeter()
  resetRateLimitCache()
  clearPasteReadCache()
  request.viewer = null
  request.username = null
  request.cookies.clear()
  request.headers = new Headers()
}

export async function seedUser(id: string) {
  await getDb()
    .insert(user)
    .values({ id, name: id, email: `${id}@example.com` })
  return id
}

interface SeedPaste {
  slug: string
  owner: string
  title?: string
  content?: string
  visibility?: Visibility
  password?: string
  burnAfterRead?: boolean
  allowRaw?: boolean
  collection?: string
  language?: string
  expiresAt?: Date
  deletedAt?: Date
}

export const marker = (slug: string) => `secret-body-of-${slug}`

export async function seedPaste(input: SeedPaste) {
  const db = getDb()
  if (input.collection) {
    await db
      .insert(collection)
      .values({ ownerId: input.owner, slug: input.collection, name: input.collection })
      .onConflictDoNothing()
  }
  const id = crypto.randomUUID()
  await db.insert(paste).values({
    id,
    slug: input.slug,
    ownerId: input.owner,
    title: input.title ?? `title-of-${input.slug}`,
    visibility: input.visibility ?? "unlisted",
    passwordHash: input.password ? await hashPassword(input.password) : null,
    burnAfterRead: input.burnAfterRead ?? false,
    allowRaw: input.allowRaw ?? true,
    collection: input.collection ?? null,
    expiresAt: input.expiresAt ?? null,
    deletedAt: input.deletedAt ?? null,
  })
  await db.insert(pasteFile).values({
    pasteId: id,
    position: 0,
    name: "a.txt",
    language: input.language ?? "text",
    content: input.content ?? marker(input.slug),
  })
  return { id, slug: input.slug }
}

export async function unlock(slug: string) {
  const [row] = await getDb().select().from(paste).where(eq(paste.slug, slug))
  if (!row?.passwordHash) throw new Error(`${slug} has no password`)
  request.cookies.set(unlockCookieName(slug), await unlockToken(slug, row.passwordHash))
}

export async function starCount() {
  return (await getDb().select().from(pasteStar)).length
}

export async function pasteRow(slug: string) {
  const [row] = await getDb().select().from(paste).where(eq(paste.slug, slug))
  return row
}

export async function viewDayTotal(slug: string) {
  const row = await pasteRow(slug)
  if (!row) return 0
  const days = await getDb().select().from(pasteViewDay).where(eq(pasteViewDay.pasteId, row.id))
  return days.reduce((total, day) => total + day.views, 0)
}

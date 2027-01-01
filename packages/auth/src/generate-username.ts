import type { Database } from "@workspace/db"
import { rateLimit, user } from "@workspace/db/schema"
import { eq, inArray, or, sql } from "drizzle-orm"
import { transliterate } from "transliteration"

import { toUsername } from "./username"

const FALLBACK = "user"

const CLAIM_SECONDS = 60

const MAX_NUMBERED = 50

export function toGeneratedUsername(value: string | null | undefined) {
  return value ? toUsername(transliterate(value)) : null
}

async function claim(db: Database, name: string) {
  const fresh = sql`${rateLimit.windowStart} <= now() - make_interval(secs => ${CLAIM_SECONDS})`
  const rows = await db
    .insert(rateLimit)
    .values({ key: `username-claim:${name}`, count: 1 })
    .onConflictDoUpdate({
      target: rateLimit.key,
      set: { windowStart: sql`now()`, count: 1 },
      setWhere: fresh,
    })
    .returning({ key: rateLimit.key })
  return rows.length > 0
}

async function claimFirstFree(db: Database, names: string[]) {
  if (names.length === 0) return null
  const taken = new Set(
    (
      await db.select({ username: user.username }).from(user).where(inArray(user.username, names))
    ).map((row) => row.username),
  )
  for (const name of names) if (!taken.has(name) && (await claim(db, name))) return name
  return null
}

export async function generateUsername(db: Database, candidates: (string | null | undefined)[]) {
  const usable = [...new Set(candidates.map(toGeneratedUsername).filter((value) => value !== null))]
  const plain = await claimFirstFree(db, usable)
  if (plain) return plain

  const base = (usable[0] ?? FALLBACK).slice(0, 24).replace(/[-_]+$/, "") || FALLBACK
  const prefix = `${base}-`
  const rows = await db
    .select({ username: user.username })
    .from(user)
    .where(or(eq(user.username, base), sql`starts_with(${user.username}, ${prefix})`))
  const taken = new Set(rows.map((row) => row.username))
  const numbered: string[] = []
  if (base.length >= 3 && !taken.has(base)) numbered.push(base)
  for (let suffix = 2; numbered.length < MAX_NUMBERED; suffix++)
    if (!taken.has(`${prefix}${suffix}`)) numbered.push(`${prefix}${suffix}`)
  const next = await claimFirstFree(db, numbered)
  if (next) return next

  return `${prefix}${Math.floor(10_000 + Math.random() * 90_000)}`
}

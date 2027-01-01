import "server-only"

import { type ApiPaste, type ApiPasteSummary, apiTagSchema, MAX_TAGS } from "@sniptide/contracts"
import { allowedPaste } from "@workspace/db/moderation"
import { collection as collectionTable, paste as pasteTable, pasteFile } from "@workspace/db/schema"
import {
  and,
  arrayContains,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  isNull,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from "drizzle-orm"
import { z } from "zod"

import { getDb } from "@/lib/db"
import { unexpiredWhere } from "@/lib/pastes/lifecycle"
import { matchesQuery } from "@/lib/pastes/search"

import { ApiError } from "./http"
import {
  liveOwned,
  type PasteRecord,
  shareOrigin,
  toSummaryFields,
  type Transaction,
  UUID,
  withFiles,
} from "./pastes-shared"

const LIST_LIMIT = 100
const COLLECTION_PAGE_SIZE = 50
const pasteColumns = getTableColumns(pasteTable)
const EXPIRED_FILTERS = ["exclude", "include", "only"] as const
type ExpiredFilter = (typeof EXPIRED_FILTERS)[number]
type TimestampColumn = typeof pasteTable.updatedAt

interface Cursor {
  at: string
  id: string
  v?: 2
}

const stamp = (iso: string) => sql`${iso}::timestamptz`

function expiredCondition(expired: ExpiredFilter, now: Date): SQL | undefined {
  switch (expired) {
    case "exclude":
      return unexpiredWhere(now)
    case "only":
      return lte(pasteTable.expiresAt, now)
    case "include":
      return undefined
  }
}

function ownedForList(owner: string, expired: ExpiredFilter): SQL {
  return and(
    allowedPaste(),
    eq(pasteTable.ownerId, owner),
    isNull(pasteTable.deletedAt),
    isNull(pasteTable.encryptionKeyId),
    expiredCondition(expired, new Date()),
  ) as SQL
}

async function ownsCollection(db: Transaction, owner: string, slug: string) {
  const [row] = await db
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(and(eq(collectionTable.ownerId, owner), eq(collectionTable.slug, slug)))
  return Boolean(row)
}

function cursorColumn(column: TimestampColumn, cursor: Cursor | null) {
  return cursor && cursor.v !== 2 ? sql`date_trunc('milliseconds', ${column})` : sql`${column}`
}

function preciseTimestamp(column: TimestampColumn) {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

function encodeCursor(
  record: PasteRecord & { cursorAt: string },
  field: "updatedAt" | "createdAt",
  previous: Cursor | null,
) {
  const cursor: Cursor =
    previous && previous.v !== 2
      ? { at: record[field].toISOString(), id: record.id }
      : { v: 2, at: record.cursorAt, id: record.id }
  return Buffer.from(JSON.stringify(cursor)).toString("base64url")
}

const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?Z$/

function isValidIsoTimestamp(value: string, requireMicros: boolean): boolean {
  const match = ISO_UTC_RE.exec(value)
  if (!match) return false
  if (requireMicros && match[7]?.length !== 6) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  const ms = match[7] ? Number(match[7].slice(0, 3).padEnd(3, "0")) : 0
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms))
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  )
}

function decodeCursor(value: string | null): Cursor | null {
  if (!value) return null
  try {
    if (value.length > 256) throw new Error()
    const raw = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >
    const validAt =
      typeof raw.at === "string" &&
      ((raw.v === undefined && isValidIsoTimestamp(raw.at, false)) ||
        (raw.v === 2 && isValidIsoTimestamp(raw.at, true)))
    if (!validAt || typeof raw.id !== "string" || !UUID.test(raw.id)) throw new Error()
    return raw.v === 2
      ? { v: 2, at: raw.at as string, id: raw.id }
      : { at: raw.at as string, id: raw.id }
  } catch {
    throw new ApiError(400, "The cursor isn't valid. Start again without it.")
  }
}

export const listQuerySchema = z.object({
  q: z.string().trim().max(120).default(""),
  tags: z.array(apiTagSchema).max(MAX_TAGS).default([]),
  language: z.string().trim().max(40).optional(),
  collection: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_LIMIT).default(20),
  cursor: z.string().nullable().default(null),
  expired: z.enum(EXPIRED_FILTERS).default("exclude"),
})

export function parseListQuery(params: URLSearchParams) {
  return listQuerySchema.parse({
    q: params.get("q") ?? undefined,
    tags: params.getAll("tag"),
    language: params.get("language") ?? undefined,
    collection: params.get("collection") ?? undefined,
    limit: params.get("limit") ?? undefined,
    cursor: params.get("cursor"),
    expired: params.get("expired") ?? undefined,
  })
}

export async function listCaptures(
  owner: string,
  query: z.infer<typeof listQuerySchema>,
  headers?: Headers,
): Promise<{ pastes: ApiPasteSummary[]; nextCursor: string | null }> {
  const origin = await shareOrigin(headers)
  const db = getDb()
  const cursor = decodeCursor(query.cursor)
  const updatedAt = cursorColumn(pasteTable.updatedAt, cursor)
  const conditions: (SQL | undefined)[] = [ownedForList(owner, query.expired)]
  if (query.q) conditions.push(matchesQuery(query.q))
  if (query.tags.length) conditions.push(arrayContains(pasteTable.tags, query.tags))
  if (query.collection) conditions.push(eq(pasteTable.collection, query.collection))
  if (query.language) {
    conditions.push(
      exists(
        db
          .select({ id: pasteFile.id })
          .from(pasteFile)
          .where(and(eq(pasteFile.pasteId, pasteTable.id), eq(pasteFile.language, query.language))),
      ),
    )
  }
  if (cursor) {
    const at = stamp(cursor.at)
    conditions.push(
      and(
        lte(updatedAt, at),
        or(lt(updatedAt, at), and(eq(updatedAt, at), gt(pasteTable.id, cursor.id))),
      ),
    )
  }
  const records = await db
    .select({
      ...pasteColumns,
      cursorAt: preciseTimestamp(pasteTable.updatedAt),
      languages: sql<string[]>`array(
        select f.language from ${pasteFile} f where f.paste_id = ${pasteTable}.id
        order by f.position)`,
    })
    .from(pasteTable)
    .where(and(...conditions))
    .orderBy(desc(updatedAt), asc(pasteTable.id))
    .limit(query.limit + 1)
  const visible = records.slice(0, query.limit).filter((record) => record.languages.length > 0)
  const last = visible.at(-1)
  return {
    pastes: visible.map((record) => ({
      ...toSummaryFields(record, origin),
      languages: [...new Set(record.languages)],
      bytes: record.bytes,
    })),
    nextCursor:
      records.length > query.limit && last ? encodeCursor(last, "updatedAt", cursor) : null,
  }
}

export async function collectionCaptures(
  owner: string,
  slug: string,
  cursorValue: string | null,
): Promise<{ pastes: ApiPaste[]; nextCursor: string | null } | null> {
  const origin = await shareOrigin()
  return getDb().transaction(
    async (db) => {
      if (!(await ownsCollection(db, owner, slug))) return null
      const cursor = decodeCursor(cursorValue)
      const createdAt = cursorColumn(pasteTable.createdAt, cursor)
      const cursorWhere = cursor
        ? and(
            gte(createdAt, stamp(cursor.at)),
            or(
              gt(createdAt, stamp(cursor.at)),
              and(eq(createdAt, stamp(cursor.at)), gt(pasteTable.id, cursor.id)),
            ),
          )
        : undefined
      const records = await db
        .select({
          ...getTableColumns(pasteTable),
          cursorAt: preciseTimestamp(pasteTable.createdAt),
        })
        .from(pasteTable)
        .where(and(liveOwned(owner), eq(pasteTable.collection, slug), cursorWhere))
        .orderBy(asc(createdAt), asc(pasteTable.id))
        .limit(COLLECTION_PAGE_SIZE + 1)
      const page = records.slice(0, COLLECTION_PAGE_SIZE)
      const pastes = await withFiles(page, db, origin)
      const lastId = pastes.at(-1)?.id
      const last = page.find((record) => record.id === lastId)
      return {
        pastes,
        nextCursor:
          records.length > COLLECTION_PAGE_SIZE && last
            ? encodeCursor(last, "createdAt", cursor)
            : null,
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  )
}

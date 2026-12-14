import "server-only"

import type { Database } from "@workspace/db"
import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable } from "@workspace/db/schema"
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm"

import { getSession } from "@/lib/auth"
import { getDb } from "@/lib/db"
import { DAY } from "@/lib/time"

import { cursorKey } from "./cursor"
import { PASTE_PAGE_SIZE, type PasteListQuery, sortDirection } from "./list-query"
import {
  buildSeekWhere,
  type DecodedCursor,
  encodeListToken,
  firstLanguageSql,
  isTimestampSort,
  type ListSort,
  lowerTitleSql,
  resolveListCursor,
  sortColumnSql,
} from "./list-seek"
import { TRASH_DAYS } from "./purge"
import { matchesOwnQuery } from "./search"
import { purgeTrash, readableStarsWhere, summarizePastes } from "./store"

export { listSharedPage } from "./shared-list"

export interface PasteListScope {
  mode: "mine" | "starred" | "collection" | "trash"
  collection?: string
}

async function scopeWhere(scope: PasteListScope, viewer: string, db: Pick<Database, "select">) {
  if (scope.mode === "starred") return readableStarsWhere(viewer, db)
  const deletedFilter =
    scope.mode === "trash"
      ? gte(pasteTable.deletedAt, new Date(Date.now() - TRASH_DAYS * DAY))
      : and(allowedPaste(), isNull(pasteTable.deletedAt))
  const collectionFilter =
    scope.mode === "collection" ? eq(pasteTable.collection, scope.collection ?? "") : undefined
  return and(allowedPaste(), eq(pasteTable.ownerId, viewer), deletedFilter, collectionFilter)
}

function querySearchWhere(mode: PasteListScope["mode"], q: string): SQL | undefined {
  if (!q) return undefined
  if (mode !== "starred") return matchesOwnQuery(q)
  const needle = `%${q.replace(/[\\%_]/g, "\\$&")}%`
  return or(ilike(pasteTable.title, needle), ilike(pasteTable.slug, needle))
}

function ownerFilterWhere(owner: PasteListQuery["owner"], viewer: string): SQL | undefined {
  if (owner === "mine") return and(allowedPaste(), eq(pasteTable.ownerId, viewer))
  if (owner === "shared") return ne(pasteTable.ownerId, viewer)
  return undefined
}

function listFilters(
  base: SQL | undefined,
  scope: PasteListScope,
  query: PasteListQuery,
  viewer: string,
) {
  const visibility = query.visibility.map((value) =>
    value === "burn"
      ? eq(pasteTable.burnAfterRead, true)
      : and(eq(pasteTable.visibility, value), eq(pasteTable.burnAfterRead, false)),
  )
  return and(
    base,
    querySearchWhere(scope.mode, query.q),
    query.languages.length ? inArray(firstLanguageSql, query.languages) : undefined,
    visibility.length ? or(...visibility) : undefined,
    query.collections.length
      ? and(
          allowedPaste(),
          eq(pasteTable.ownerId, viewer),
          inArray(pasteTable.collection, query.collections),
        )
      : undefined,
    ownerFilterWhere(query.owner, viewer),
  )
}

function hasActiveFilters(query: PasteListQuery) {
  return Boolean(
    query.q ||
    query.languages.length ||
    query.visibility.length ||
    query.collections.length ||
    query.owner !== "all",
  )
}

async function fetchListPageRecords(options: {
  db: Pick<Database, "select">
  filters: SQL | undefined
  sort: ListSort
  isTrash: boolean
  ascending: boolean
  cursor: DecodedCursor | null
  page: number
  total: number
}) {
  const { db, filters, sort, isTrash, ascending, cursor, page, total } = options
  const column = sortColumnSql(sort, isTrash)
  const cursorTimestamp = isTimestampSort(sort)
    ? sql<string | null>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
    : sql<null>`null`
  const seek = buildSeekWhere({ cursor, column, sort, ascending })
  const before = cursor?.direction === "before"
  const order = ascending ? asc(column) : desc(column)
  const reversed = ascending ? desc(column) : asc(column)
  const selectFields = {
    ...getTableColumns(pasteTable),
    cursorTitle: lowerTitleSql,
    cursorTimestamp,
  }
  const records = await db
    .select(selectFields)
    .from(pasteTable)
    .where(and(filters, seek))
    .orderBy(before ? reversed : order, before ? desc(pasteTable.id) : asc(pasteTable.id))
    .limit(PASTE_PAGE_SIZE)
    .offset(cursor ? 0 : (page - 1) * PASTE_PAGE_SIZE)
  if (cursor && !records.length && total > 0) {
    return db
      .select(selectFields)
      .from(pasteTable)
      .where(filters)
      .orderBy(order, asc(pasteTable.id))
      .limit(PASTE_PAGE_SIZE)
      .offset((page - 1) * PASTE_PAGE_SIZE)
  }
  return before ? records.reverse() : records
}

function buildPagination(options: {
  page: number
  pageCount: number
  total: number
  totalAll: number
  visibleRecords: Awaited<ReturnType<typeof fetchListPageRecords>>
  sort: ListSort
  key: string
}) {
  const { page, pageCount, total, totalAll, visibleRecords, sort, key } = options
  return {
    page,
    pageCount,
    total,
    totalAll,
    nextCursor:
      page < pageCount
        ? encodeListToken({
            row: visibleRecords.at(-1),
            sort,
            direction: "after",
            page: page + 1,
            key,
          })
        : undefined,
    previousCursor:
      page > 1
        ? encodeListToken({
            row: visibleRecords[0],
            sort,
            direction: "before",
            page: page - 1,
            key,
          })
        : undefined,
  }
}

export async function listPastePage(scope: PasteListScope, query: PasteListQuery) {
  const viewer = (await getSession())?.user.id ?? null
  if (!viewer) {
    return {
      pastes: [],
      query,
      pagination: { page: 1, pageCount: 1, total: 0, totalAll: 0 },
      languageOptions: [] as string[],
    }
  }
  if (scope.mode === "trash") await purgeTrash(viewer)
  return getDb().transaction(
    async (db) => {
      const base = await scopeWhere(scope, viewer, db)
      const filters = listFilters(base, scope, query, viewer)
      const [facets, matching] = await Promise.all([
        db
          .select({ language: firstLanguageSql, count: sql<number>`count(*)::int` })
          .from(pasteTable)
          .where(base)
          .groupBy(firstLanguageSql),
        hasActiveFilters(query)
          ? db
              .select({ count: sql<number>`count(*)::int` })
              .from(pasteTable)
              .where(filters)
          : [],
      ])
      const totalAll = facets.reduce((sum, row) => sum + row.count, 0)
      const total = matching[0]?.count ?? totalAll
      const pageCount = Math.max(1, Math.ceil(total / PASTE_PAGE_SIZE))
      const page = Math.min(query.page, pageCount)
      const isTrash = scope.mode === "trash"
      const sort =
        isTrash && query.sort !== "title" && query.sort !== "language" ? "updated" : query.sort
      const ascending = sortDirection({ sort, dir: query.dir }) === "asc"
      const key = cursorKey(viewer, scope, query)
      const cursor = resolveListCursor({ raw: query.cursor, key, page, sort })
      const records = await fetchListPageRecords({
        db,
        filters,
        sort,
        isTrash,
        ascending,
        cursor,
        page,
        total,
      })
      const pastes = await summarizePastes(records, viewer, db)
      const visibleSlugs = new Set(pastes.map((paste) => paste.slug))
      const visibleRecords = records.filter((record) => visibleSlugs.has(record.slug))
      return {
        pastes,
        query: { ...query, page },
        pagination: buildPagination({
          page,
          pageCount,
          total,
          totalAll,
          visibleRecords,
          sort,
          key,
        }),
        languageOptions: facets.map((row) => row.language).sort(),
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  )
}

export async function trashTotals() {
  const viewer = (await getSession())?.user.id
  if (!viewer) return { count: 0, bytes: 0 }
  const [row] = await getDb()
    .select({
      count: sql<number>`count(*)::int`,
      bytes: sql<number>`coalesce(sum(${pasteTable.bytes}), 0)::float8`,
    })
    .from(pasteTable)
    .where(and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNotNull(pasteTable.deletedAt)))
  return row ?? { count: 0, bytes: 0 }
}

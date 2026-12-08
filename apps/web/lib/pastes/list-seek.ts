import "server-only"

import { paste as pasteTable } from "@workspace/db/schema"
import { and, eq, gt, gte, isNotNull, isNull, lt, lte, or, type SQL, sql } from "drizzle-orm"
import { decodeCursor, encodeCursor } from "./cursor"
import type { PasteListQuery } from "./list-query"

export type ListSort = PasteListQuery["sort"]
export type DecodedCursor = NonNullable<ReturnType<typeof decodeCursor>>

export const firstLanguageSql = sql<string>`coalesce(${pasteTable.firstLanguage}, 'text')`
export const lowerTitleSql = sql<string>`lower(${pasteTable.title})`
const visibilityRankSql = sql`(case when ${pasteTable.burnAfterRead} then 3 when ${pasteTable.visibility} = 'public' then 0 when ${pasteTable.visibility} = 'unlisted' then 1 else 2 end)`

export function sortColumnSql(sort: ListSort, isTrash: boolean): SQL {
  switch (sort) {
    case "title":
      return lowerTitleSql
    case "views":
      return sql`${pasteTable.views}`
    case "expires":
      return sql`${pasteTable.expiresAt}`
    case "language":
      return firstLanguageSql
    case "visibility":
      return visibilityRankSql
    case "updated":
      return isTrash ? sql`${pasteTable.deletedAt}` : sql`${pasteTable.updatedAt}`
  }
}

export function isTimestampSort(sort: ListSort) {
  return sort === "updated" || sort === "expires"
}

function isValidIsoMicros(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 23) === value.slice(0, 23)
  )
}

export function resolveListCursor(options: {
  raw: string | undefined
  key: string
  page: number
  sort: ListSort
}): DecodedCursor | null {
  if (options.sort === "language" || options.sort === "visibility") return null
  const cursor = decodeCursor(options.raw, options.key, options.page)
  if (!cursor) return null
  if (isTimestampSort(options.sort)) {
    const validNull = cursor.value === null && options.sort === "expires"
    return validNull || isValidIsoMicros(cursor.value) ? cursor : null
  }
  if (options.sort === "views") return typeof cursor.value === "number" ? cursor : null
  return typeof cursor.value === "string" ? cursor : null
}

export function buildSeekWhere(options: {
  cursor: DecodedCursor | null
  column: SQL
  sort: ListSort
  ascending: boolean
}): SQL | undefined {
  const { cursor, column, sort, ascending } = options
  if (!cursor) return undefined
  const before = cursor.direction === "before"
  const id = before ? lt(pasteTable.id, cursor.id) : gt(pasteTable.id, cursor.id)
  if (cursor.value === null) {
    return before === ascending
      ? or(isNotNull(column), and(isNull(column), id))
      : and(isNull(column), id)
  }
  const compare = ascending !== before ? gt(column, cursor.value) : lt(column, cursor.value)
  const seek = or(
    compare,
    and(eq(column, cursor.value), id),
    sort === "expires" && before !== ascending ? isNull(column) : undefined,
  )
  if (sort !== "updated") return seek
  const bound = ascending !== before ? gte(column, cursor.value) : lte(column, cursor.value)
  return and(bound, seek)
}

export function encodeListToken(options: {
  row:
    | { id: string; views: number; cursorTitle: string; cursorTimestamp: string | null }
    | undefined
  sort: ListSort
  direction: "before" | "after"
  page: number
  key: string
}) {
  const { row, sort, direction, page, key } = options
  if (!row || sort === "language" || sort === "visibility") return undefined
  let value: string | number | null
  if (sort === "views") value = row.views
  else if (sort === "title") value = row.cursorTitle
  else value = row.cursorTimestamp
  return encodeCursor({ id: row.id, value, direction, page, key })
}

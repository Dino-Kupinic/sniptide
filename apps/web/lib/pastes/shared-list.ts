import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent } from "@workspace/db/moderation"
import { paste as pasteTable, pasteShare, user } from "@workspace/db/schema"
import { and, asc, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm"

import { getSession } from "@/lib/auth"
import { getDb } from "@/lib/db"

import { PASTE_PAGE_SIZE } from "./list-query"
import { firstLanguageSql } from "./list-seek"
import { pasteAuthor } from "./shared-access"
import { sharedDirection, type SharedListQuery } from "./shared-list-query"
import { sharedWithWhere } from "./shares"
import { summarizePastes } from "./store"
import type { Person } from "./types"

const sharePasteJoin = and(allowedParent(pasteShare.pasteId), eq(pasteShare.pasteId, pasteTable.id))

const sharedSortColumns: Record<SharedListQuery["sort"], SQL> = {
  shared: sql`${pasteShare.createdAt}`,
  updated: sql`${pasteTable.updatedAt}`,
  title: sql`lower(${pasteTable.title})`,
  language: firstLanguageSql,
  owner: sql`lower(${user.name})`,
  access: sql`${pasteShare.access}`,
}

function sharedFilters(base: SQL | undefined, query: SharedListQuery) {
  const needle = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`
  return and(
    base,
    query.q ? or(ilike(pasteTable.title, needle), ilike(pasteTable.slug, needle)) : undefined,
    query.languages.length ? inArray(firstLanguageSql, query.languages) : undefined,
    query.owners.length ? inArray(pasteTable.ownerId, query.owners) : undefined,
    query.access.length ? inArray(pasteShare.access, query.access) : undefined,
  )
}

async function loadSharedFacets(
  db: Pick<Database, "select" | "selectDistinct">,
  base: SQL | undefined,
  filters: SQL | undefined,
  filtered: boolean,
) {
  const countTotals = (where: SQL | undefined) =>
    db
      .select({
        count: sql<number>`count(*)::int`,
        people: sql<number>`count(distinct ${pasteTable.ownerId})::int`,
      })
      .from(pasteShare)
      .innerJoin(pasteTable, sharePasteJoin)
      .where(where)
  const baseTotals = Promise.resolve(countTotals(base))
  const [[all], [matching], languages, owners] = await Promise.all([
    baseTotals,
    filtered ? countTotals(filters) : baseTotals,
    db
      .selectDistinct({ language: firstLanguageSql })
      .from(pasteShare)
      .innerJoin(pasteTable, sharePasteJoin)
      .where(base),
    db
      .selectDistinct({
        id: user.id,
        name: user.name,
        username: user.username,
        displayUsername: user.displayUsername,
        image: user.image,
      })
      .from(pasteShare)
      .innerJoin(pasteTable, sharePasteJoin)
      .innerJoin(user, eq(user.id, pasteTable.ownerId))
      .where(base)
      .orderBy(user.name, user.id),
  ])
  return { all, matching, languages, owners }
}

function mapSharedEntries(
  records: Array<{ paste: typeof pasteTable.$inferSelect; share: typeof pasteShare.$inferSelect }>,
  summaries: Map<string, Awaited<ReturnType<typeof summarizePastes>>[number]>,
) {
  return records.flatMap(({ paste, share }) => {
    const summary = summaries.get(paste.slug)
    return summary
      ? [
          {
            paste: summary,
            share: {
              slug: paste.slug,
              access: share.access,
              sharedAt: share.createdAt.getTime(),
              seen: share.seenAt !== null,
            },
          },
        ]
      : []
  })
}

export async function listSharedPage(query: SharedListQuery) {
  const viewer = (await getSession())?.user.id
  if (!viewer) {
    return {
      entries: [],
      query: { ...query, page: 1 },
      pagination: { page: 1, pageCount: 1, total: 0, totalAll: 0 },
      languageOptions: [] as string[],
      ownerOptions: [] as (Person & { id: string })[],
      peopleCount: 0,
    }
  }
  return getDb().transaction(
    async (db) => {
      const base = sharedWithWhere(viewer)
      const filters = sharedFilters(base, query)
      const filtered = Boolean(
        query.q || query.languages.length || query.owners.length || query.access.length,
      )
      const { all, matching, languages, owners } = await loadSharedFacets(
        db,
        base,
        filters,
        filtered,
      )
      const total = matching?.count ?? 0
      const pageCount = Math.max(1, Math.ceil(total / PASTE_PAGE_SIZE))
      const page = Math.min(query.page, pageCount)
      const column = sharedSortColumns[query.sort]
      const records = await db
        .select({ paste: pasteTable, share: pasteShare })
        .from(pasteShare)
        .innerJoin(pasteTable, sharePasteJoin)
        .innerJoin(user, eq(user.id, pasteTable.ownerId))
        .where(filters)
        .orderBy(sharedDirection(query) === "asc" ? asc(column) : desc(column), asc(pasteTable.id))
        .limit(PASTE_PAGE_SIZE)
        .offset((page - 1) * PASTE_PAGE_SIZE)
      const summaries = new Map(
        (
          await summarizePastes(
            records.map(({ paste }) => paste),
            viewer,
            db,
          )
        ).map((s) => [s.slug, s]),
      )
      return {
        entries: mapSharedEntries(records, summaries),
        query: { ...query, page },
        pagination: { page, pageCount, total, totalAll: all?.count ?? 0 },
        languageOptions: languages.map(({ language }) => language).sort(),
        ownerOptions: owners.map((owner) => pasteAuthor(owner)),
        peopleCount: matching?.people ?? 0,
      }
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  )
}

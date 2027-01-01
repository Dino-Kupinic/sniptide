import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteShare, pasteStar } from "@workspace/db/schema"
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm"
import { cookies } from "next/headers"
import { cache } from "react"

import {
  defaultSidebarViews,
  type PasteSectionView,
  type SidebarViews,
} from "@/components/shell/sidebar-state"
import { getDb } from "@/lib/db"

import { unexpiredWhere } from "./lifecycle"
import { slugFromRoute } from "./links"
import { viewerId } from "./records"
import { findMatches, matchesOwnQuery } from "./search"
import type { PasteRecord } from "./shared-access"
import { sharedWithWhere } from "./shares"
import {
  type NavCounts,
  PASTE_SEARCH_LIMIT,
  PASTE_SEARCH_MAX_LENGTH,
  type PasteSearchResult,
  type SidebarData,
} from "./types"
import { unlockCookieName, unlockToken, verifyUnlockToken } from "./unlock"

async function unlockedStarIds(viewer: string, db: Pick<Database, "select">) {
  const jar = await cookies()
  const prefix = unlockCookieName("")
  const slugs = jar
    .getAll()
    .filter(({ name }) => name.startsWith(prefix))
    .map(({ name }) => slugFromRoute(name.slice(prefix.length)))
    .filter((slug) => slug.length > 0 && slug.length <= 72)
  if (slugs.length === 0) return []
  const candidates = await db
    .select({ id: pasteTable.id, slug: pasteTable.slug, hash: pasteTable.passwordHash })
    .from(pasteTable)
    .innerJoin(pasteStar, eq(pasteStar.pasteId, pasteTable.id))
    .where(
      and(
        eq(pasteStar.userId, viewer),
        inArray(pasteTable.slug, slugs),
        isNotNull(pasteTable.passwordHash),
      ),
    )
  const verified = await Promise.all(
    candidates.map(async (record) =>
      record.hash &&
      verifyUnlockToken(
        jar.get(unlockCookieName(record.slug))?.value,
        await unlockToken(record.slug, record.hash),
      )
        ? record.id
        : null,
    ),
  )
  return verified.filter((id) => id !== null)
}

export async function readableStarsWhere(viewer: string, db: Pick<Database, "select"> = getDb()) {
  const unlocked = await unlockedStarIds(viewer, db)
  return and(
    allowedPaste(),
    isNull(pasteTable.deletedAt),
    exists(
      db
        .select({ id: pasteStar.pasteId })
        .from(pasteStar)
        .where(and(eq(pasteStar.userId, viewer), eq(pasteStar.pasteId, pasteTable.id))),
    ),
    or(
      and(allowedPaste(), eq(pasteTable.ownerId, viewer)),
      and(
        eq(pasteTable.burnAfterRead, false),
        unexpiredWhere(),
        exists(
          db
            .select({ id: pasteShare.pasteId })
            .from(pasteShare)
            .where(
              and(
                eq(pasteShare.userId, viewer),
                and(allowedParent(pasteShare.pasteId), eq(pasteShare.pasteId, pasteTable.id)),
                isNull(pasteShare.leftAt),
              ),
            ),
        ),
      ),
      and(
        eq(pasteTable.burnAfterRead, false),
        ne(pasteTable.visibility, "private"),
        unexpiredWhere(),
        or(
          isNull(pasteTable.passwordHash),
          unlocked.length ? inArray(pasteTable.id, unlocked) : sql`false`,
        ),
      ),
    ),
  )
}

export async function isStarred(slug: string) {
  const viewer = await viewerId()
  if (!viewer) return false
  const [row] = await getDb()
    .select({ userId: pasteStar.userId })
    .from(pasteStar)
    .innerJoin(pasteTable, eq(pasteStar.pasteId, pasteTable.id))
    .where(and(eq(pasteStar.userId, viewer), allowedPaste(), eq(pasteTable.slug, slug)))
  return Boolean(row)
}

export async function starredSlugs(slugs?: string[]) {
  const viewer = await viewerId()
  if (!viewer || slugs?.length === 0) return new Set<string>()
  const rows = await getDb()
    .select({ slug: pasteTable.slug })
    .from(pasteStar)
    .innerJoin(pasteTable, eq(pasteStar.pasteId, pasteTable.id))
    .where(
      and(
        allowedPaste(),
        eq(pasteStar.userId, viewer),
        slugs ? inArray(pasteTable.slug, slugs) : undefined,
      ),
    )
  return new Set(rows.map((row) => row.slug))
}

async function loadCounts(
  db: Database,
  viewer: string,
  stars: ReturnType<typeof readableStarsWhere>,
): Promise<NavCounts> {
  const [[own], [starred], [shared]] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(pasteTable)
      .where(and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNull(pasteTable.deletedAt))),
    stars.then((where) =>
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(pasteTable)
        .where(where),
    ),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(pasteShare)
      .innerJoin(
        pasteTable,
        and(allowedParent(pasteShare.pasteId), eq(pasteShare.pasteId, pasteTable.id)),
      )
      .where(sharedWithWhere(viewer)),
  ])
  return { pastes: own?.count ?? 0, starred: starred?.count ?? 0, shared: shared?.count ?? 0 }
}

export async function navCounts(): Promise<NavCounts> {
  const viewer = await viewerId()
  if (!viewer) return { pastes: 0, starred: 0, shared: 0 }
  return loadCounts(getDb(), viewer, readableStarsWhere(viewer))
}

function sidebarOrder(sort: PasteSectionView["sort"]) {
  if (sort === "views") return [desc(pasteTable.views), desc(pasteTable.updatedAt), pasteTable.id]
  if (sort === "title") return [asc(sql`lower(${pasteTable.title})`), pasteTable.id]
  return [desc(pasteTable.updatedAt), pasteTable.id]
}

function sidebarVisibility(visibility: PasteSectionView["visibility"]) {
  return visibility === "all" ? undefined : eq(pasteTable.visibility, visibility)
}

export const sidebarData = cache(
  async (views: SidebarViews = defaultSidebarViews): Promise<SidebarData> => {
    const viewer = await viewerId()
    if (!viewer) return { counts: { pastes: 0, starred: 0, shared: 0 }, recent: [], starred: [] }
    const db = getDb()
    const stars = readableStarsWhere(viewer)
    const [counts, recent, starred] = await Promise.all([
      loadCounts(db, viewer, stars),
      db
        .select()
        .from(pasteTable)
        .where(
          and(
            allowedPaste(),
            eq(pasteTable.ownerId, viewer),
            isNull(pasteTable.deletedAt),
            sidebarVisibility(views.pastes.visibility),
          ),
        )
        .orderBy(...sidebarOrder(views.pastes.sort))
        .limit(views.pastes.limit),
      stars.then((where) =>
        db
          .select()
          .from(pasteTable)
          .where(and(where, sidebarVisibility(views.starred.visibility)))
          .orderBy(...sidebarOrder(views.starred.sort))
          .limit(views.starred.limit),
      ),
    ])
    const starSlugs = await starredSlugs([...recent, ...starred].map((record) => record.slug))
    const row = (record: PasteRecord) => ({
      slug: record.slug,
      title: record.title,
      owned: record.ownerId === viewer,
      starred: starSlugs.has(record.slug),
      collection: record.ownerId === viewer ? record.collection : null,
      expiresAt: record.expiresAt?.getTime() ?? null,
      updatedAt: record.updatedAt.getTime(),
      encryptionKeyId: record.encryptionKeyId,
    })
    return { counts, recent: recent.map(row), starred: starred.map(row) }
  },
)

export async function searchOwnPastes(
  text: string,
  limit = PASTE_SEARCH_LIMIT,
): Promise<PasteSearchResult> {
  const viewer = await viewerId()
  const query = text.trim().slice(0, PASTE_SEARCH_MAX_LENGTH)
  if (!viewer || !query) return { hits: [], total: 0 }
  const where = and(
    allowedPaste(),
    eq(pasteTable.ownerId, viewer),
    isNull(pasteTable.deletedAt),
    matchesOwnQuery(query),
  )
  const db = getDb()
  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: pasteTable.id,
        slug: pasteTable.slug,
        title: pasteTable.title,
        updatedAt: pasteTable.updatedAt,
        encrypted: sql<boolean>`${pasteTable.encryptionKeyId} is not null`,
      })
      .from(pasteTable)
      .where(where)
      .orderBy(desc(pasteTable.updatedAt), pasteTable.id)
      .limit(limit),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(pasteTable)
      .where(where),
  ])
  const matches = await findMatches(
    db,
    rows.filter((row) => !row.encrypted),
    query,
  )
  return {
    hits: rows.map((row) => ({
      slug: row.slug,
      title: row.title,
      updatedAt: row.updatedAt.getTime(),
      match: matches.get(row.id) ?? null,
    })),
    total: count?.count ?? 0,
  }
}

import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import {
  paste as pasteTable,
  pasteFile,
  pasteRevision,
  pasteShare,
  pasteViewDay,
  user,
} from "@workspace/db/schema"
import {
  and,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm"
import { cache } from "react"

import { getDb } from "@/lib/db"
import { recordAccountRead } from "@/lib/instance-activity"
import { agentClientOf } from "@/lib/onboarding"

import { ms, recordExpired, viewerId } from "./records"
import { type AuthorRow, canOpenLink, pasteAuthor, type PasteRecord, utcDay } from "./shared-access"
import { sharedWithWhere } from "./shares"
import type { Paste, PasteSummary, Person } from "./types"

const VIEW_HISTORY_DAYS = 60

function summariesOf(options: {
  records: PasteRecord[]
  viewer: string | null
  days: (typeof pasteViewDay.$inferSelect)[]
  authors: AuthorRow[]
  withHistory: boolean
  firstDay: number
}): PasteSummary[] {
  const people = new Map<string, Person>(
    options.authors.map((author) => [author.id, pasteAuthor(author)]),
  )
  const history = new Map<string, number[]>()
  for (const day of options.days) {
    const series = history.get(day.pasteId) ?? Array<number>(VIEW_HISTORY_DAYS).fill(0)
    series[day.day - options.firstDay] = day.views
    history.set(day.pasteId, series)
  }
  return options.records
    .filter((record) => record.firstLanguage !== null)
    .map((record) => {
      const viewsByDay = options.withHistory
        ? (history.get(record.id) ?? Array<number>(VIEW_HISTORY_DAYS).fill(0))
        : []
      const author = people.get(record.ownerId) ?? pasteAuthor(null, record.ownerId)
      return {
        slug: record.slug,
        title: record.title,
        description: record.description,
        language: record.firstLanguage ?? "text",
        bytes: record.bytes,
        visibility: record.visibility,
        password: record.passwordHash,
        burnAfterRead: record.burnAfterRead,
        allowRaw: record.allowRaw,
        markdownView: record.markdownView,
        encryptionKeyId: record.encryptionKeyId,
        collection: record.collection,
        owner: record.ownerId === options.viewer ? null : author,
        author,
        views: record.views,
        uniqueViews: record.uniqueViews,
        agentReads: record.agentReads,
        createdBy:
          record.createdVia === "web"
            ? null
            : { via: record.createdVia, agent: agentClientOf(record.createdByAgent) },
        viewsByDay,
        createdAt: ms(record.createdAt),
        updatedAt: ms(record.updatedAt),
        expiresAt: ms(record.expiresAt),
        deletedAt: ms(record.deletedAt),
        burnedAt: ms(record.burnedAt),
      }
    })
}

async function loadRevisionsPage(db: Database, pasteId: string, requestedPage: number) {
  const where = and(allowedParent(pasteRevision.pasteId), eq(pasteRevision.pasteId, pasteId))
  const [total] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(pasteRevision)
    .where(where)
  const revisionCount = total?.count ?? 0
  const revisionPageCount = Math.max(1, Math.ceil(revisionCount / 20))
  const revisionPage = Math.min(Math.max(1, requestedPage), revisionPageCount)
  const revisions = await db
    .select({
      id: pasteRevision.id,
      message: pasteRevision.message,
      createdAt: pasteRevision.createdAt,
      restorable: sql<boolean>`${pasteRevision.snapshot} is not null`,
    })
    .from(pasteRevision)
    .where(where)
    .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
    .limit(20)
    .offset((revisionPage - 1) * 20)
  return { revisionCount, revisionPageCount, revisionPage, revisions }
}

async function hydrate(
  record: PasteRecord,
  viewer: string | null,
  requestedRevisionPage = 1,
): Promise<Paste | null> {
  const db = getDb()
  const today = utcDay(Date.now())
  const firstDay = today - VIEW_HISTORY_DAYS + 1
  const [rev, files, days, authors] = await Promise.all([
    loadRevisionsPage(db, record.id, requestedRevisionPage),
    db
      .select({
        ...getTableColumns(pasteFile),
        bytes: sql<number>`octet_length(${pasteFile.content})::int`,
      })
      .from(pasteFile)
      .where(and(allowedParent(pasteFile.pasteId), eq(pasteFile.pasteId, record.id)))
      .orderBy(pasteFile.position, pasteFile.id),
    db
      .select()
      .from(pasteViewDay)
      .where(
        and(
          allowedParent(pasteViewDay.pasteId),
          eq(pasteViewDay.pasteId, record.id),
          gte(pasteViewDay.day, firstDay),
          lt(pasteViewDay.day, today + 1),
        ),
      ),
    db
      .select({
        id: user.id,
        name: user.name,
        username: user.username,
        displayUsername: user.displayUsername,
        image: user.image,
      })
      .from(user)
      .where(eq(user.id, record.ownerId)),
  ])
  const bytes = files.reduce((total, file) => total + file.bytes, 0)
  const [summary] = summariesOf({
    records: [{ ...record, bytes, firstLanguage: files[0]?.language ?? null }],
    viewer,
    days,
    authors,
    withHistory: true,
    firstDay,
  })
  if (!summary || files.length === 0) return null
  return {
    ...summary,
    version: record.version,
    revisionCount: rev.revisionCount,
    revisionPage: rev.revisionPage,
    revisionPageCount: rev.revisionPageCount,
    files: files.map(({ name, language, content }) => ({ name, language, content })),
    revisions: rev.revisions.map(({ id, message, createdAt, restorable }) => ({
      id,
      message,
      createdAt: ms(createdAt),
      restorable,
    })),
  }
}

export async function summarizePastes(
  records: PasteRecord[],
  viewer: string,
  db: Pick<Database, "select"> = getDb(),
): Promise<PasteSummary[]> {
  if (records.length === 0) return []
  const authors = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      displayUsername: user.displayUsername,
      image: user.image,
    })
    .from(user)
    .where(inArray(user.id, [...new Set(records.map((record) => record.ownerId))]))
  return summariesOf({
    records,
    viewer,
    days: [],
    authors,
    withHistory: false,
    firstDay: utcDay(Date.now()) - VIEW_HISTORY_DAYS + 1,
  })
}

export async function viewerMayRead(
  record: PasteRecord,
  viewer: string | null,
  db: Pick<Database, "select"> = getDb(),
) {
  if (record.deletedAt) return false
  if (record.ownerId === viewer) return true
  if (record.burnAfterRead) return false
  return !recordExpired(record) && (await canOpenLink(record, viewer, db)) === "ok"
}

function appPasteWhere(slug: string, viewer: string) {
  return and(
    allowedPaste(),
    eq(pasteTable.slug, slug),
    or(
      and(
        and(allowedPaste(), eq(pasteTable.ownerId, viewer)),
        and(allowedPaste(), isNull(pasteTable.deletedAt)),
      ),
      exists(
        getDb()
          .select({ id: pasteShare.pasteId })
          .from(pasteShare)
          .where(
            and(
              and(allowedParent(pasteShare.pasteId), eq(pasteShare.pasteId, pasteTable.id)),
              sharedWithWhere(viewer),
            ),
          ),
      ),
    ),
  )
}

export const getPaste = cache(async (slug: string, revisionPage = 1) => {
  const viewer = await viewerId()
  if (!viewer) return null
  const [record] = await getDb().select().from(pasteTable).where(appPasteWhere(slug, viewer))
  if (!record) return null
  const loaded = await hydrate(record, viewer, revisionPage)
  if (loaded) recordAccountRead(viewer, "web")
  return loaded
})

export async function getComparisonRevisions(slug: string) {
  const viewer = await viewerId()
  if (!viewer) return null
  const [record] = await getDb().select().from(pasteTable).where(appPasteWhere(slug, viewer))
  if (!record) return null
  return getDb()
    .select({
      id: pasteRevision.id,
      message: pasteRevision.message,
      snapshot: pasteRevision.snapshot,
    })
    .from(pasteRevision)
    .where(
      and(
        allowedParent(pasteRevision.pasteId),
        eq(pasteRevision.pasteId, record.id),
        sql`${pasteRevision.snapshot} is not null`,
      ),
    )
    .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
}

export const getPasteMeta = cache(async (slug: string) => {
  const viewer = await viewerId()
  if (!viewer) return null
  const [row] = await getDb()
    .select({ title: pasteTable.title })
    .from(pasteTable)
    .where(appPasteWhere(slug, viewer))
  return row ?? null
})

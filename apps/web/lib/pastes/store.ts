import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import {
  pasteFile,
  pasteRevision,
  pasteShare,
  pasteStar,
  paste as pasteTable,
  pasteViewDay,
  pasteVisit,
  user,
} from "@workspace/db/schema"
import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm"
import { cookies, headers as requestHeaders } from "next/headers"
import { cache } from "react"
import {
  defaultSidebarViews,
  type PasteSectionView,
  type SidebarViews,
} from "@/components/shell/sidebar-state"
import { runAfter } from "@/lib/after"
import { getDb } from "@/lib/db"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { initials } from "@/lib/format"
import { recordAccountRead } from "@/lib/instance-activity"
import { queueScreening } from "@/lib/moderation/queue"
import { recordNotifications } from "@/lib/notifications/record"
import { agentClientOf } from "@/lib/onboarding"
import { DAY } from "@/lib/time"
import { customLink, isCustomLink } from "./links"
import {
  changePasteSharing,
  createPasteRecord,
  type RestoreResult,
  replacePaste,
  restorePasteRevision,
  sealPasteRevision,
  setPasteCollectionRecord,
  trashPasteRecord,
  type UpdateOptions,
  type UpdateResult,
} from "./mutations"

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

import { recordPasteEvent } from "./events"
import { isHumanVisit } from "./hit"
import { isLive, liveWhere, openToAnyone, restoredFields, unexpiredWhere } from "./lifecycle"
import { type PasswordField, passwordIntent } from "./password-intent"
import { hashPassword } from "./passwords"
import type { PastePreview } from "./preview"
import { TRASH_DAYS } from "./purge"
import {
  getCachedRaw,
  getCachedSharedSnapshot,
  setCachedRaw,
  setCachedSharedSnapshot,
} from "./read-cache"

export { PasteBudgetError } from "./budget"
export { PasteCollectionError } from "./mutations"

import { parsePasteInput } from "./schema"
import { findMatches, matchesOwnQuery } from "./search"
import type {
  NavCounts,
  Paste,
  PasteFile,
  PasteInput,
  PasteSummary,
  Person,
  SharedPaste,
  ShareInvite,
  SharingInput,
  SidebarData,
} from "./types"
import { PASTE_SEARCH_LIMIT, PASTE_SEARCH_MAX_LENGTH, type PasteSearchResult } from "./types"
import { unlockCookieName, unlockToken } from "./unlock"

// Pastes in Postgres (packages/db/src/schema/pastes.ts). Every paste belongs to one account; the
// signed-in viewer sees their own pastes in the app, and anyone can open a paste's public link
// (subject to visibility, password and expiry).
//
// The owner can also invite other accounts by email or username (paste_share). An invited person
// sees the paste in Shared with me and can open it in the app and by its link, whatever its
// visibility or password, until the owner removes them or they leave.
//
// Content readers authorize before loading files: `getPaste` for app screens,
// `readSharedPaste` for share pages and `readRawFile` for raw downloads. Keep new content
// reads behind the same access rules.

export { TRASH_DAYS }

import { findOwned, findRecord, ms, recordExpired, requireViewerId, viewerId } from "./records"
import { isSharedWith, sharedWithWhere } from "./shares"

// How many days of views the charts show.
const VIEW_HISTORY_DAYS = 60

type PasteRecord = typeof pasteTable.$inferSelect

function utcDay(time: number) {
  return Math.floor(time / DAY)
}

// List summaries use the stored first language and size. View history and authors load in
// one query each; file contents and revisions stay unloaded.
async function summarize(
  records: PasteRecord[],
  viewer: string | null,
  withHistory = false,
  db: Pick<Database, "select"> = getDb(),
): Promise<PasteSummary[]> {
  if (records.length === 0) return []
  const ids = records.map((record) => record.id)
  const today = utcDay(Date.now())
  const firstDay = today - VIEW_HISTORY_DAYS + 1

  const [days, authors] = await Promise.all([
    withHistory
      ? db
          .select()
          .from(pasteViewDay)
          .where(
            and(
              and(allowedParent(pasteViewDay.pasteId), inArray(pasteViewDay.pasteId, ids)),
              gte(pasteViewDay.day, firstDay),
              lt(pasteViewDay.day, today + 1),
            ),
          )
      : [],
    db
      .select({
        id: user.id,
        name: user.name,
        username: user.username,
        displayUsername: user.displayUsername,
        image: user.image,
      })
      .from(user)
      .where(inArray(user.id, [...new Set(records.map((record) => record.ownerId))])),
  ])

  return summariesOf(records, viewer, days, authors, withHistory, firstDay)
}

function summariesOf(
  records: PasteRecord[],
  viewer: string | null,
  days: (typeof pasteViewDay.$inferSelect)[],
  authors: Pick<
    typeof user.$inferSelect,
    "id" | "name" | "username" | "displayUsername" | "image"
  >[],
  withHistory: boolean,
  firstDay: number,
): PasteSummary[] {
  const people = new Map<string, Person>(
    authors.map((author) => [
      author.id,
      {
        username: author.displayUsername ?? author.username ?? author.name,
        handle: author.username,
        name: author.name,
        initials: initials(author.name),
        id: author.id,
        image: author.image,
      },
    ]),
  )

  const history = new Map<string, number[]>()
  for (const day of days) {
    let series = history.get(day.pasteId)
    if (!series) {
      series = Array<number>(VIEW_HISTORY_DAYS).fill(0)
      history.set(day.pasteId, series)
    }
    series[day.day - firstDay] = day.views
  }
  return records
    .filter((record) => record.firstLanguage !== null)
    .map((record) => {
      const viewsByDay = withHistory
        ? (history.get(record.id) ?? Array<number>(VIEW_HISTORY_DAYS).fill(0))
        : []
      const author = people.get(record.ownerId) ?? {
        username: "unknown",
        handle: null,
        name: "Unknown",
        initials: "?",
        id: record.ownerId,
        image: null,
      }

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
        encryptionKeyId: record.encryptionKeyId,
        collection: record.collection,
        owner: record.ownerId === viewer ? null : author,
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

// The full Paste for one record the viewer may read: its summary plus every file's content and
// the revision history.
async function hydrate(
  record: PasteRecord,
  viewer: string | null,
  requestedRevisionPage = 1,
): Promise<Paste | null> {
  const db = getDb()
  const today = utcDay(Date.now())
  const firstDay = today - VIEW_HISTORY_DAYS + 1
  const [{ revisionCount, revisionPageCount, revisionPage, revisions }, files, days, authors] =
    await Promise.all([
      (async () => {
        const [total] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(pasteRevision)
          .where(and(allowedParent(pasteRevision.pasteId), eq(pasteRevision.pasteId, record.id)))
        const revisionCount = total?.count ?? 0
        const revisionPageCount = Math.max(1, Math.ceil(revisionCount / 20))
        const revisionPage = Math.min(Math.max(1, requestedRevisionPage), revisionPageCount)
        const revisions = await db
          .select({
            id: pasteRevision.id,
            message: pasteRevision.message,
            createdAt: pasteRevision.createdAt,
            restorable: sql<boolean>`${pasteRevision.snapshot} is not null`,
          })
          .from(pasteRevision)
          .where(and(allowedParent(pasteRevision.pasteId), eq(pasteRevision.pasteId, record.id)))
          .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
          .limit(20)
          .offset((revisionPage - 1) * 20)
        return { revisionCount, revisionPageCount, revisionPage, revisions }
      })(),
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
  const [summary] = summariesOf(
    [{ ...record, bytes, firstLanguage: files[0]?.language ?? null }],
    viewer,
    days,
    authors,
    true,
    firstDay,
  )
  if (!summary || files.length === 0) return null

  return {
    ...summary,
    version: record.version,
    revisionCount,
    revisionPage,
    revisionPageCount,
    files: files.map(({ name, language, content }) => ({ name, language, content })),
    revisions: revisions.map(({ id, message, createdAt, restorable }) => ({
      id,
      message,
      createdAt: ms(createdAt),
      restorable,
    })),
  }
}

// Whether the paste is gone from its link: trashed, burned or expired.
function notLive(record: PasteRecord | null): record is null {
  return !record || !isLive(record)
}

export async function purgeTrash(owner: string) {
  await getDb().execute(
    sql`DELETE FROM paste WHERE id IN (SELECT id FROM paste WHERE owner_id = ${owner} AND legal_hold_case IS NULL AND deleted_at < ${new Date(Date.now() - TRASH_DAYS * DAY).toISOString()} ORDER BY deleted_at, id LIMIT 500 FOR UPDATE SKIP LOCKED)`,
  )
}

// Whether the viewer may open this paste right now: their own, one shared with them, or one whose
// public link is open to them. Stars never widen that, so they are checked against it when made and when listed.
async function viewerMayRead(
  record: PasteRecord,
  viewer: string | null,
  db: Pick<Database, "select"> = getDb(),
) {
  if (record.deletedAt) return false
  if (record.ownerId === viewer) return true
  if (record.burnAfterRead) return false
  return !recordExpired(record) && (await canOpenLink(record, viewer, db)) === "ok"
}

// Build the readable-star predicate before paging/counting. Only password-protected stars
// with a supplied unlock cookie need a hash lookup; ordinary stars are filtered entirely in SQL.
export async function readableStarsWhere(viewer: string, db: Pick<Database, "select"> = getDb()) {
  const jar = await cookies()
  const cookieSlugs = jar
    .getAll()
    .filter(({ name }) => name.startsWith(unlockCookieName("")))
    .map(({ name }) => name.slice(unlockCookieName("").length))
    .filter((slug) => slug.length > 0 && slug.length <= 40)
  const candidates = cookieSlugs.length
    ? await db
        .select({ id: pasteTable.id, slug: pasteTable.slug, hash: pasteTable.passwordHash })
        .from(pasteTable)
        .innerJoin(pasteStar, eq(pasteStar.pasteId, pasteTable.id))
        .where(
          and(
            eq(pasteStar.userId, viewer),
            inArray(pasteTable.slug, cookieSlugs),
            isNotNull(pasteTable.passwordHash),
          ),
        )
    : []
  const unlocked = (
    await Promise.all(
      candidates.map(async (record) =>
        record.hash &&
        jar.get(unlockCookieName(record.slug))?.value ===
          (await unlockToken(record.slug, record.hash))
          ? record.id
          : null,
      ),
    )
  ).filter((id) => id !== null)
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

// Slugs of every paste the viewer has starred, so a list marks its rows with one query.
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

// Pastes the app's screens open for the viewer: their own, and ones shared with them.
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

// A paste for the app's screens (detail, edit, duplicate): one of the viewer's own, or one shared
// with them. Anyone else's paste, a trashed one and a missing one all come back as null.
export const getPaste = cache(async (slug: string, revisionPage = 1) => {
  const viewer = await viewerId()
  if (!viewer) return null
  const [record] = await getDb().select().from(pasteTable).where(appPasteWhere(slug, viewer))
  if (!record) return null
  const loaded = await hydrate(record, viewer, revisionPage)
  if (loaded) recordAccountRead(viewer, "web")
  return loaded
})

// Apply the same app access and moderation rules as the history page.
export async function getComparisonRevisions(slug: string) {
  const viewer = await viewerId()
  if (!viewer) return null
  const [record] = await getDb().select().from(pasteTable).where(appPasteWhere(slug, viewer))
  if (!record) return null
  const rows = await getDb()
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
  return rows
}

// Metadata never needs content, view history or revision rows.
export const getPasteMeta = cache(async (slug: string) => {
  const viewer = await viewerId()
  if (!viewer) return null
  const [row] = await getDb()
    .select({ title: pasteTable.title })
    .from(pasteTable)
    .where(appPasteWhere(slug, viewer))
  return row ?? null
})

export type SharedRead =
  | { status: "ok"; paste: SharedPaste; owned: boolean; signedIn: boolean }
  // A burn-after-read paste before an explicit reveal, for every visitor including its owner.
  // `encryptionKeyId` lets the page check the reader's key before the one read is spent.
  | { status: "sealed"; owned: boolean; signedIn: boolean; encryptionKeyId: string | null }
  // A password paste before its unlock cookie, for every visitor including its owner.
  | { status: "locked"; owned: boolean; signedIn: boolean }
  | { status: "missing" }

// A live paste (not trashed, not expired) by its link, or null.
async function findLiveRecord(slug: string) {
  const record = await findRecord(slug)
  return record && isLive(record) ? record : null
}

// Memoized per server render, so the share page and its generateMetadata share one lookup. Only
// for reads: a burn claim still re-checks the row in its own UPDATE.
const findSharedRecord = cache(findLiveRecord)

// Whether the visitor may open the paste's public link: its owner and the people it's shared with
// always can; everyone else needs a public or unlisted paste and, if it has one, the password
// (proved by the unlock cookie). `asVisitor` is the share page's rule: the owner opening their
// public or unlisted paste's link is asked for its password like anyone they send it to, so they
// see what those people see. People it's shared with keep skipping it, which is what an invite
// grants. Raw files, print and stars keep the owner's own access.
async function canOpenLink(
  record: PasteRecord,
  viewer: string | null,
  db: Pick<Database, "select"> = getDb(),
  options: { asVisitor?: boolean } = {},
) {
  const owned = record.ownerId === viewer
  if (owned && (record.visibility === "private" || !options.asVisitor)) return "ok" as const
  if (!owned && (await isSharedWith(record, viewer, db, options.asVisitor))) return "ok" as const
  if (record.visibility === "private") return "missing" as const
  if (record.passwordHash) {
    const cookie = (await cookies()).get(unlockCookieName(record.slug))?.value
    if (cookie !== (await unlockToken(record.slug, record.passwordHash))) return "locked" as const
  }
  return "ok" as const
}

async function claimBurn(tx: Transaction, record: PasteRecord, now: Date, owned: boolean) {
  const [row] = await tx
    .update(pasteTable)
    .set({
      version: sql`${pasteTable.version} + 1`,
      views: sql`${pasteTable.views} + 1`,
      uniqueViews: sql`${pasteTable.uniqueViews} + 1`,
      deletedAt: now,
      burnedAt: now,
    })
    .where(eq(pasteTable.id, record.id))
    .returning()
  if (!row) throw new Error("The locked burn paste disappeared.")
  // A cached share page would keep offering the reveal.
  purgeEdgeCache([record.slug])
  await tx
    .insert(pasteViewDay)
    .values({ pasteId: record.id, day: utcDay(now.getTime()), views: 1 })
    .onConflictDoUpdate({
      target: [pasteViewDay.pasteId, pasteViewDay.day],
      set: { views: sql`${pasteViewDay.views} + 1` },
    })
  // The owner who burns their own paste already knows.
  if (!owned) {
    await recordNotifications(tx, [{ userId: record.ownerId, kind: "burned", pasteId: record.id }])
  }
  return row
}

async function lockSharedRead(tx: Transaction, slug: string) {
  const where = and(allowedPaste(), eq(pasteTable.slug, slug))
  const [ordinary] = await tx
    .select()
    .from(pasteTable)
    .where(and(where, eq(pasteTable.burnAfterRead, false)))
    .for("share")
  if (ordinary) return ordinary
  const [record] = await tx.select().from(pasteTable).where(where).for("update")
  return record ?? null
}

// Load only the public projection, after the caller has authorized and locked the paste.
async function loadSharedPaste(tx: Transaction, record: PasteRecord): Promise<SharedPaste | null> {
  const [files, [author]] = await Promise.all([
    tx
      .select({ name: pasteFile.name, language: pasteFile.language, content: pasteFile.content })
      .from(pasteFile)
      .where(and(allowedParent(pasteFile.pasteId), eq(pasteFile.pasteId, record.id)))
      .orderBy(pasteFile.position, pasteFile.id),
    tx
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
  if (files.length === 0 || recordExpired(record)) return null
  return {
    slug: record.slug,
    title: record.title,
    files,
    author: pasteAuthor(author),
    updatedAt: ms(record.updatedAt),
    expiresAt: ms(record.expiresAt),
    views: record.views,
    burnAfterRead: record.burnAfterRead,
    allowRaw: record.allowRaw,
    encryptionKeyId: record.encryptionKeyId,
  }
}

async function canOpenSnapshot(
  record: {
    slug: string
    ownerId: string
    visibility: PasteRecord["visibility"]
    passwordHash: string | null
    burnAfterRead: boolean
    shared: boolean
  },
  viewer: string | null,
  asVisitor: boolean,
) {
  const owned = record.ownerId === viewer
  if (owned && (record.visibility === "private" || !asVisitor)) return "ok" as const
  if (!owned && record.shared && (!record.burnAfterRead || asVisitor)) return "ok" as const
  if (record.visibility === "private") return "missing" as const
  if (record.passwordHash) {
    const cookie = (await cookies()).get(unlockCookieName(record.slug))?.value
    if (cookie !== (await unlockToken(record.slug, record.passwordHash))) return "locked" as const
  }
  return "ok" as const
}

// Single-statement MVCC snapshot of a live shared paste, its author, share access and files.
// Memoized per React render so generateMetadata and the share page execute one query total with
// no read transaction or FOR SHARE lock contention. Anonymous public/unlisted snapshots also use
// the short-TTL in-process LRU cache (invalidated immediately on mutations).
const loadSharedSnapshot = cache(async (slug: string, viewer: string | null) => {
  if (viewer === null) {
    const cached = getCachedSharedSnapshot(slug)
    if (cached) return cached
  }
  const [row] = await getDb()
    .select({
      id: pasteTable.id,
      slug: pasteTable.slug,
      ownerId: pasteTable.ownerId,
      title: pasteTable.title,
      visibility: pasteTable.visibility,
      passwordHash: pasteTable.passwordHash,
      burnAfterRead: pasteTable.burnAfterRead,
      allowRaw: pasteTable.allowRaw,
      encryptionKeyId: pasteTable.encryptionKeyId,
      updatedAt: pasteTable.updatedAt,
      expiresAt: pasteTable.expiresAt,
      deletedAt: pasteTable.deletedAt,
      burnedAt: pasteTable.burnedAt,
      views: pasteTable.views,
      authorId: user.id,
      authorName: user.name,
      authorUsername: user.username,
      authorDisplayUsername: user.displayUsername,
      authorImage: user.image,
      authorCreatedAt: user.createdAt,
      shared: viewer
        ? sql<boolean>`exists(select 1 from ${pasteShare} where ${pasteShare.pasteId} = ${pasteTable.id} and ${pasteShare.userId} = ${viewer} and ${pasteShare.leftAt} is null)`
        : sql<boolean>`false`,
      files: sql<PasteFile[]>`case when not ${pasteTable.burnAfterRead} then coalesce((
        select json_agg(
          json_build_object('name', f.name, 'language', f.language, 'content', f.content)
          order by f.position, f.id
        )
        from ${pasteFile} f where f.paste_id = ${pasteTable}.id
      ), '[]'::json) else '[]'::json end`,
    })
    .from(pasteTable)
    .leftJoin(user, eq(user.id, pasteTable.ownerId))
    .where(and(allowedPaste(), eq(pasteTable.slug, slug), liveWhere()))
    .limit(1)
  if (
    row &&
    viewer === null &&
    isLive(row) &&
    openToAnyone(row) &&
    row.files.length > 0 &&
    !recordExpired(row)
  ) {
    setCachedSharedSnapshot(slug, {
      ...row,
      passwordHash: null,
      burnAfterRead: false,
      deletedAt: null,
      burnedAt: null,
      shared: false,
    })
  }
  return row ?? null
})

type SharedPageMeta =
  | { kind: "preview"; preview: PastePreview }
  | { kind: "meta"; title: string; visibility: PasteRecord["visibility"]; ownerCreatedAt: Date }
  | null

function buildSharedMeta(
  row: {
    slug: string
    title: string
    visibility: PasteRecord["visibility"]
    passwordHash: string | null
    burnAfterRead: boolean
    encryptionKeyId: string | null
    authorCreatedAt: Date | null
    files: PasteFile[]
  },
  ownerAccessOk: boolean,
): SharedPageMeta {
  if (!row.authorCreatedAt) return null
  const first = row.files[0]
  if (openToAnyone(row) && first) {
    return {
      kind: "preview",
      preview: {
        slug: row.slug,
        title: row.title,
        unlisted: row.visibility === "unlisted",
        name: first.name,
        language: first.language,
        content: "",
        ownerCreatedAt: row.authorCreatedAt,
      },
    }
  }
  if (row.burnAfterRead || !ownerAccessOk) return null
  return {
    kind: "meta",
    title: row.title,
    visibility: row.visibility,
    ownerCreatedAt: row.authorCreatedAt,
  }
}

function toSharedPaste(
  row: {
    slug: string
    title: string
    updatedAt: Date
    expiresAt: Date | null
    views: number
    burnAfterRead: boolean
    allowRaw: boolean
    encryptionKeyId: string | null
  },
  files: PasteFile[],
  author:
    | {
        id: string
        name: string
        username: string | null
        displayUsername: string | null
        image: string | null
      }
    | undefined,
): SharedPaste {
  return {
    slug: row.slug,
    title: row.title,
    files,
    author: pasteAuthor(author),
    updatedAt: ms(row.updatedAt),
    expiresAt: ms(row.expiresAt),
    views: row.views,
    burnAfterRead: row.burnAfterRead,
    allowRaw: row.allowRaw,
    encryptionKeyId: row.encryptionKeyId,
  }
}

async function readUnlockedShared(
  slug: string,
  viewer: string | null,
): Promise<{ read: SharedRead; meta: SharedPageMeta }> {
  const row = await loadSharedSnapshot(slug, viewer)
  if (!row || !isLive(row)) return { read: { status: "missing" }, meta: null }
  const owned = row.ownerId === viewer
  const [verdict, metaVerdict] = await Promise.all([
    canOpenSnapshot(row, viewer, true),
    canOpenSnapshot(row, viewer, false),
  ])
  const meta = buildSharedMeta(row, metaVerdict === "ok")
  if (verdict === "locked")
    return { read: { status: verdict, owned, signedIn: viewer !== null }, meta }
  if (verdict !== "ok") return { read: { status: verdict }, meta }
  if (row.burnAfterRead) {
    return {
      read: {
        status: "sealed",
        owned,
        signedIn: viewer !== null,
        encryptionKeyId: row.encryptionKeyId,
      },
      meta,
    }
  }
  if (row.files.length === 0 || recordExpired(row))
    return { read: { status: "missing" }, meta: null }

  const paste = toSharedPaste(
    row,
    row.files,
    row.authorId
      ? {
          id: row.authorId,
          name: row.authorName ?? "Unknown",
          username: row.authorUsername,
          displayUsername: row.authorDisplayUsername,
          image: row.authorImage,
        }
      : undefined,
  )
  return { read: { status: "ok", paste, owned, signedIn: viewer !== null }, meta }
}

async function readLockedSharedVisit(
  slug: string,
  viewer: string | null,
): Promise<{ read: SharedRead; meta: SharedPageMeta; countedId?: string }> {
  const now = new Date()
  const day = utcDay(now.getTime())
  return getDb().transaction(async (tx) => {
    // Acquire FOR SHARE on the paste row first so concurrent mutations (burn, private, password,
    // revoke, moderation, file edits) finish committing before authorization and files are read.
    const [record] = await tx
      .select()
      .from(pasteTable)
      .where(and(allowedPaste(), eq(pasteTable.slug, slug)))
      .for("share")
    if (!record || !isLive(record)) return { read: { status: "missing" }, meta: null }
    const owned = record.ownerId === viewer

    // Fast exits for anonymous visitors before loading files or author.
    if (viewer === null) {
      if (record.visibility === "private") return { read: { status: "missing" }, meta: null }
      if (record.passwordHash) {
        const cookie = (await cookies()).get(unlockCookieName(record.slug))?.value
        if (cookie !== (await unlockToken(record.slug, record.passwordHash))) {
          return { read: { status: "locked", owned: false, signedIn: false }, meta: null }
        }
      }
      if (record.burnAfterRead) {
        return {
          read: {
            status: "sealed",
            owned: false,
            signedIn: false,
            encryptionKeyId: record.encryptionKeyId,
          },
          meta: null,
        }
      }
      if (recordExpired(record)) return { read: { status: "missing" }, meta: null }

      // Anonymous authorized public/unlisted visit: load files + author and queue the visit in
      // one post-lock statement.
      const [detail] = await tx.execute<{
        files: PasteFile[]
        author_id: string | null
        author_name: string | null
        author_username: string | null
        author_display_username: string | null
        author_image: string | null
        author_created_at: Date | null
      }>(sql`
        WITH f AS (
          SELECT name, language, content
          FROM ${pasteFile}
          WHERE paste_id = ${record.id}
          ORDER BY position, id
        ),
        v AS (
          INSERT INTO ${pasteVisit} (paste_id, accepted_at, day)
          SELECT ${record.id}, ${now}, ${day}
          WHERE EXISTS (SELECT 1 FROM f)
        )
        SELECT
          coalesce(
            (SELECT json_agg(json_build_object('name', name, 'language', language, 'content', content)) FROM f),
            '[]'::json
          ) AS files,
          u.id AS author_id,
          u.name AS author_name,
          u.username AS author_username,
          u.display_username AS author_display_username,
          u.image AS author_image,
          u.created_at AS author_created_at
        FROM (SELECT 1) AS _one
        LEFT JOIN ${user} u ON u.id = ${record.ownerId}
      `)
      const files = Array.isArray(detail?.files) ? detail.files : []
      if (files.length === 0) return { read: { status: "missing" }, meta: null }
      const authorCreatedAt = detail?.author_created_at ? new Date(detail.author_created_at) : null
      const meta = buildSharedMeta({ ...record, authorCreatedAt, files }, true)
      const paste = toSharedPaste(
        record,
        files,
        detail?.author_id
          ? {
              id: detail.author_id,
              name: detail.author_name ?? "Unknown",
              username: detail.author_username,
              displayUsername: detail.author_display_username,
              image: detail.author_image,
            }
          : undefined,
      )
      return {
        read: { status: "ok", paste, owned: false, signedIn: false },
        meta,
        countedId: record.id,
      }
    }

    // Signed-in visitor: load share status, author and files in one post-lock statement.
    const [detail] = await tx.execute<{
      shared: boolean
      files: PasteFile[]
      author_id: string | null
      author_name: string | null
      author_username: string | null
      author_display_username: string | null
      author_image: string | null
      author_created_at: Date | null
    }>(sql`
      SELECT
        ${
          owned
            ? sql`false`
            : sql`EXISTS (
                SELECT 1 FROM ${pasteShare}
                WHERE paste_id = ${record.id} AND user_id = ${viewer} AND left_at IS NULL
              )`
        } AS shared,
        CASE WHEN NOT ${record.burnAfterRead} THEN coalesce(
          (
            SELECT json_agg(
              json_build_object('name', f.name, 'language', f.language, 'content', f.content)
              ORDER BY f.position, f.id
            )
            FROM ${pasteFile} f
            WHERE f.paste_id = ${record.id}
          ),
          '[]'::json
        ) ELSE '[]'::json END AS files,
        u.id AS author_id,
        u.name AS author_name,
        u.username AS author_username,
        u.display_username AS author_display_username,
        u.image AS author_image,
        u.created_at AS author_created_at
      FROM (SELECT 1) AS _one
      LEFT JOIN ${user} u ON u.id = ${record.ownerId}
    `)
    const shared = Boolean(detail?.shared)
    const files = Array.isArray(detail?.files) ? detail.files : []
    const snapshot = { ...record, shared }
    const [verdict, metaVerdict] = await Promise.all([
      canOpenSnapshot(snapshot, viewer, true),
      canOpenSnapshot(snapshot, viewer, false),
    ])
    const authorCreatedAt = detail?.author_created_at ? new Date(detail.author_created_at) : null
    const meta = buildSharedMeta({ ...record, authorCreatedAt, files }, metaVerdict === "ok")
    if (verdict === "locked") return { read: { status: verdict, owned, signedIn: true }, meta }
    if (verdict !== "ok") return { read: { status: verdict }, meta }
    if (record.burnAfterRead) {
      return {
        read: {
          status: "sealed",
          owned,
          signedIn: true,
          encryptionKeyId: record.encryptionKeyId,
        },
        meta,
      }
    }
    if (files.length === 0 || recordExpired(record))
      return { read: { status: "missing" }, meta: null }
    if (!owned) {
      await tx.insert(pasteVisit).values({ pasteId: record.id, acceptedAt: now, day })
    }
    const paste = toSharedPaste(
      record,
      files,
      detail?.author_id
        ? {
            id: detail.author_id,
            name: detail.author_name ?? "Unknown",
            username: detail.author_username,
            displayUsername: detail.author_display_username,
            image: detail.author_image,
          }
        : undefined,
    )
    return {
      read: { status: "ok", paste, owned, signedIn: true },
      meta,
      ...(!owned ? { countedId: record.id } : {}),
    }
  })
}

// Per-request memoized share route load shared between generateMetadata and /[slug]/page.tsx so
// each HTTP request queries Postgres once regardless of whether the visit is counted.
export const readSharedRoute = cache(async (slug: string, visit: boolean) => {
  const viewer = await viewerId()
  if (!visit) return readUnlockedShared(slug, viewer)
  const result = await readLockedSharedVisit(slug, viewer)
  if (result.countedId) {
    const hdrs = await requestHeaders()
    const pasteId = result.countedId
    await runAfter(() => recordPasteEvent(pasteId, "view", hdrs))
  }
  if (viewer) recordAccountRead(viewer, "web")
  return { read: result.read, meta: result.meta }
})

// Read a share page without ever claiming a burn paste. Burn reads stay sealed for everyone, the
// owner included, as do visits from link previews, scanners and prefetches. Ordinary visits queue
// a view.
export async function readSharedPaste(
  slug: string,
  options: { visit?: boolean } = {},
): Promise<SharedRead> {
  const viewer = await viewerId()
  if (!options.visit) return (await readUnlockedShared(slug, viewer)).read
  const result = await readLockedSharedVisit(slug, viewer)
  if (result.countedId) {
    const hdrs = await requestHeaders()
    const pasteId = result.countedId
    await runAfter(() => recordPasteEvent(pasteId, "view", hdrs))
  }
  if (viewer) recordAccountRead(viewer, "web")
  return result.read
}

// Only the explicit reveal POST uses this operation. Authorization and content loading stay
// inside the row lock, so exactly one reader can claim a live burn-after-read paste. Its owner is
// one of those readers: on the share link a burn applies to everyone, so an owner who wants to
// look without using it up opens it in the app instead.
export async function revealSharedPaste(
  slug: string,
): Promise<Exclude<SharedRead, { status: "sealed" }>> {
  const viewer = await viewerId()
  const result = await getDb().transaction(
    async (tx): Promise<Exclude<SharedRead, { status: "sealed" }> & { countedId?: string }> => {
      const record = await lockSharedRead(tx, slug)
      if (notLive(record)) return { status: "missing" }
      const verdict = await canOpenLink(record, viewer, tx, { asVisitor: true })
      const owned = record.ownerId === viewer
      if (verdict === "locked") return { status: verdict, owned, signedIn: viewer !== null }
      if (verdict !== "ok") return { status: verdict }
      const paste = await loadSharedPaste(tx, record)
      if (!paste) return { status: "missing" }
      const burn = record.burnAfterRead
      if (burn) paste.views = (await claimBurn(tx, record, new Date(), owned)).views
      return {
        status: "ok",
        paste,
        owned,
        signedIn: viewer !== null,
        ...(burn ? { countedId: record.id } : {}),
      }
    },
  )
  const { countedId, ...read } = result
  if (countedId) await recordPasteEvent(countedId, "view")
  if (viewer && read.status === "ok") recordAccountRead(viewer, "web")
  return read
}

function pasteAuthor(
  author:
    | {
        id: string
        name: string
        username: string | null
        displayUsername: string | null
        image: string | null
      }
    | undefined,
): SharedPaste["author"] {
  return author
    ? {
        name: author.name,
        username: author.displayUsername ?? author.username ?? author.name,
        handle: author.username,
        initials: initials(author.name),
        id: author.id,
        image: author.image,
      }
    : {
        name: "Unknown",
        username: "unknown",
        handle: null,
        initials: "?",
        id: "unknown",
        image: null,
      }
}

const sharedAccess = cache(async (slug: string) => {
  const record = await findSharedRecord(slug)
  if (!record) return { status: "missing" as const }
  const viewer = await viewerId()
  const verdict = await canOpenLink(record, viewer)
  if (verdict !== "ok") return { status: verdict }
  return { status: "ok" as const, record, viewer, owned: record.ownerId === viewer }
})

export type RawRead =
  | { status: "ok"; file: PasteFile; cacheable: boolean; expiresAt: number | null }
  | { status: "missing" }
  | { status: "locked" }
  | { status: "forbidden" }

// Authorize before touching content and load only the requested file (or the first-file fallback)
// in one MVCC snapshot with no transaction or row lock. Anonymous public/unlisted reads also use
// the short-TTL in-process LRU cache (invalidated immediately on mutations).
export async function readRawFile(
  slug: string,
  name: string | null,
  incomingHeaders?: Headers,
): Promise<RawRead> {
  // Test harnesses mock viewer/header state through next/headers rather than synthetic Request
  // headers, so the direct-header fast path applies only outside test runs.
  const directHeaders = process.env.NODE_ENV === "test" ? undefined : incomingHeaders
  const hasSessionCookie = (directHeaders?.get("cookie") ?? "").includes("session_token=")
  const viewer = directHeaders && !hasSessionCookie ? null : await viewerId()
  if (viewer === null) {
    const cached = getCachedRaw(slug, name)
    if (cached) {
      const hdrs = directHeaders ?? (await requestHeaders())
      await runAfter(() => recordPasteEvent(cached.id, "raw", hdrs))
      return {
        status: "ok",
        file: cached.file,
        cacheable: true,
        expiresAt: cached.pasteExpiresAt,
      }
    }
  }
  const [row] = await getDb()
    .select({
      id: pasteTable.id,
      slug: pasteTable.slug,
      ownerId: pasteTable.ownerId,
      visibility: pasteTable.visibility,
      passwordHash: pasteTable.passwordHash,
      burnAfterRead: pasteTable.burnAfterRead,
      encryptionKeyId: pasteTable.encryptionKeyId,
      allowRaw: pasteTable.allowRaw,
      expiresAt: pasteTable.expiresAt,
      deletedAt: pasteTable.deletedAt,
      burnedAt: pasteTable.burnedAt,
      shared: viewer
        ? sql<boolean>`exists(select 1 from ${pasteShare} where ${pasteShare.pasteId} = ${pasteTable.id} and ${pasteShare.userId} = ${viewer} and ${pasteShare.leftAt} is null)`
        : sql<boolean>`false`,
      file: sql<PasteFile | null>`case when ${pasteTable.encryptionKeyId} is null and (${
        viewer ? sql`${pasteTable.ownerId} = ${viewer} or ` : sql``
      }(not ${pasteTable.burnAfterRead} and ${pasteTable.allowRaw})) then (
        select json_build_object('name', f.name, 'language', f.language, 'content', f.content)
        from ${pasteFile} f
        where f.paste_id = ${pasteTable}.id
        order by ${
          name === null ? sql`f.position asc` : sql`(f.name = ${name}) desc, f.position asc`
        }, f.id asc
        limit 1
      ) else null end`,
    })
    .from(pasteTable)
    .where(and(allowedPaste(), eq(pasteTable.slug, slug), liveWhere()))
    .limit(1)

  if (!row || !isLive(row)) return { status: "missing" }
  const verdict = await canOpenSnapshot(row, viewer, false)
  if (verdict !== "ok") return { status: verdict }
  const owned = row.ownerId === viewer
  // A raw URL can't carry the key, so an encrypted paste has no raw file, for its owner either.
  if (row.encryptionKeyId || (!owned && (row.burnAfterRead || !row.allowRaw)))
    return { status: "forbidden" }
  if (!row.file || recordExpired(row)) return { status: "missing" }
  const cacheable = viewer === null && openToAnyone(row) && row.allowRaw
  const expiresAt = ms(row.expiresAt)
  if (cacheable) {
    setCachedRaw(slug, name, { id: row.id, file: row.file, pasteExpiresAt: expiresAt })
  }
  if (!owned) {
    const hdrs = directHeaders ?? (await requestHeaders())
    await runAfter(() => recordPasteEvent(row.id, "raw", hdrs))
  }
  return { status: "ok", file: row.file, cacheable, expiresAt }
}

// A visitor copied a paste's code on the share page. Counted like a view: not for the owner, and
// only for a paste the visitor could open.
export async function recordCopy(slug: string) {
  const access = await sharedAccess(slug)
  if (access.status === "ok" && !access.owned) await recordPasteEvent(access.record.id, "copy")
}

// A share page served from a CDN's cache reports its visit here (components/paste/view-beacon.tsx),
// counted like a view on the server: not for the owner, not for a burn-after-read paste, and only
// for a paste the visitor could open. `headers` are the visit's, with the page's own referrer.
export async function recordBeaconView(slug: string, headers: Headers) {
  if (!isHumanVisit(headers)) return
  const access = await sharedAccess(slug)
  if (access.status !== "ok" || access.owned || access.record.burnAfterRead) return
  const now = new Date()
  await getDb()
    .insert(pasteVisit)
    .values({ pasteId: access.record.id, acceptedAt: now, day: utcDay(now.getTime()) })
  await recordPasteEvent(access.record.id, "view", headers)
}

// The share page's title and indexing, without loading files or counting a view. A title is
// content too, so it's null for burn-after-read pastes and for pastes the visitor can't open.
export async function readSharedMeta(slug: string) {
  const access = await sharedAccess(slug)
  if (access.status !== "ok" || access.record.burnAfterRead) return null
  const [metadata] = await getDb()
    .select({
      title: pasteTable.title,
      visibility: pasteTable.visibility,
      ownerCreatedAt: user.createdAt,
    })
    .from(pasteTable)
    .innerJoin(user, eq(user.id, pasteTable.ownerId))
    .where(
      and(
        allowedPaste(),
        eq(pasteTable.id, access.record.id),
        eq(pasteTable.version, access.record.version),
      ),
    )
  return metadata ?? null
}

// Preview and embed queries check access in the same snapshot as the file contents.
function publicPasteWhere(slug: string) {
  return and(
    eq(pasteTable.slug, slug),
    allowedPaste(),
    liveWhere(),
    inArray(pasteTable.visibility, ["public", "unlisted"]),
    isNull(pasteTable.passwordHash),
    eq(pasteTable.burnAfterRead, false),
    isNull(pasteTable.encryptionKeyId),
  )
}

// Link previews ignore sessions and unlock cookies and never count a view.
export async function readPublicPreview(slug: string): Promise<PastePreview | null> {
  const [preview] = await getDb()
    .select({
      slug: pasteTable.slug,
      title: pasteTable.title,
      unlisted: sql<boolean>`${pasteTable.visibility} = 'unlisted'`,
      name: pasteFile.name,
      language: pasteFile.language,
      content: sql<string>`left(${pasteFile.content}, 4000)`,
      ownerCreatedAt: user.createdAt,
    })
    .from(pasteTable)
    .innerJoin(pasteFile, eq(pasteFile.pasteId, pasteTable.id))
    .innerJoin(user, eq(user.id, pasteTable.ownerId))
    .where(publicPasteWhere(slug))
    .orderBy(pasteFile.position, pasteFile.id)
    .limit(1)
  return preview ?? null
}

// The embed view runs inside other sites' pages, so like the preview card it ignores sessions and
// unlock cookies: a private, protected or one-time paste never opens there, even for its owner.
// Unlisted pastes do, since whoever has the link may already read them. No views or burn claims.
export async function readEmbedPaste(slug: string): Promise<SharedPaste | null> {
  const rows = await getDb()
    .select({
      paste: {
        slug: pasteTable.slug,
        title: pasteTable.title,
        updatedAt: pasteTable.updatedAt,
        expiresAt: pasteTable.expiresAt,
        views: pasteTable.views,
        allowRaw: pasteTable.allowRaw,
      },
      file: { name: pasteFile.name, language: pasteFile.language, content: pasteFile.content },
      author: {
        id: user.id,
        name: user.name,
        username: user.username,
        displayUsername: user.displayUsername,
        image: user.image,
      },
    })
    .from(pasteTable)
    .leftJoin(pasteFile, eq(pasteFile.pasteId, pasteTable.id))
    .leftJoin(user, eq(user.id, pasteTable.ownerId))
    .where(publicPasteWhere(slug))
    .orderBy(pasteFile.position, pasteFile.id)
  const [first] = rows
  if (!first) return null
  return {
    ...first.paste,
    files: rows.flatMap(({ file }) => (file ? [file] : [])),
    author: pasteAuthor(first.author ?? undefined),
    updatedAt: ms(first.paste.updatedAt),
    expiresAt: ms(first.paste.expiresAt),
    burnAfterRead: false,
    encryptionKeyId: null,
  }
}

// Only the owner may send a link to the instance's configured channel. Protected links aren't
// useful to a channel, and a bot must never consume a one-time paste.
export async function readWebhookPaste(slug: string) {
  const record = await findOwned(slug)
  if (notLive(record) || !openToAnyone(record)) return null
  return { slug: record.slug, title: record.title, visibility: record.visibility }
}

// The stored password hash of a paste someone could be asked to unlock, for the unlock route.
export async function getUnlockHash(slug: string) {
  const record = await findLiveRecord(slug)
  return record && record.visibility !== "private" ? record.passwordHash : null
}

async function sharedCount(viewer: string) {
  const [row] = await getDb()
    .select({ count: sql<number>`count(*)::int` })
    .from(pasteShare)
    .innerJoin(
      pasteTable,
      and(allowedParent(pasteShare.pasteId), eq(pasteShare.pasteId, pasteTable.id)),
    )
    .where(sharedWithWhere(viewer))
  return row?.count ?? 0
}

export async function navCounts(): Promise<NavCounts> {
  const viewer = await viewerId()
  if (!viewer) return { pastes: 0, starred: 0, shared: 0 }
  const db = getDb()
  const stars = readableStarsWhere(viewer)
  const [[own], [starred], shared] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(pasteTable)
      .where(and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNull(pasteTable.deletedAt))),
    stars.then((where) =>
      db.select({ count: sql<number>`count(*)::int` }).from(pasteTable).where(where),
    ),
    sharedCount(viewer),
  ])
  return { pastes: own?.count ?? 0, starred: starred?.count ?? 0, shared }
}

// The order a sidebar section lists its pastes in, from its filter menu.
function sidebarOrder(sort: PasteSectionView["sort"]) {
  if (sort === "views") return [desc(pasteTable.views), desc(pasteTable.updatedAt), pasteTable.id]
  if (sort === "title") return [asc(sql`lower(${pasteTable.title})`), pasteTable.id]
  return [desc(pasteTable.updatedAt), pasteTable.id]
}

function sidebarVisibility(visibility: PasteSectionView["visibility"]) {
  return visibility === "all" ? undefined : eq(pasteTable.visibility, visibility)
}

// The sidebar's sections. `views` holds each section's filter, sort and length from the sidebar
// cookie; the counts for "View all" stay unfiltered.
export const sidebarData = cache(
  async (views: SidebarViews = defaultSidebarViews): Promise<SidebarData> => {
    const viewer = await viewerId()
    if (!viewer) return { counts: { pastes: 0, starred: 0, shared: 0 }, recent: [], starred: [] }
    const db = getDb()
    const stars = readableStarsWhere(viewer)
    const [[own], [starCount], recent, starred, shared] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(pasteTable)
        .where(and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNull(pasteTable.deletedAt))),
      stars.then((where) =>
        db.select({ count: sql<number>`count(*)::int` }).from(pasteTable).where(where),
      ),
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
      sharedCount(viewer),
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
    return {
      counts: { pastes: own?.count ?? 0, starred: starCount?.count ?? 0, shared },
      recent: recent.map(row),
      starred: starred.map(row),
    }
  },
)

// The command menu's paste search: the viewer's own pastes that match the text the way
// search_snippets does (matchesOwnQuery), latest first, each with where it matched when the title
// and slug don't show it.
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
    db.select({ count: sql<number>`count(*)::int` }).from(pasteTable).where(where),
  ])
  // An encrypted paste's files are ciphertext, so it never shows a match from them.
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

// The dashboard can hydrate its bounded recent selections without exposing the SQL layer.
export async function summarizePastes(
  records: PasteRecord[],
  viewer: string,
  db: Pick<Database, "select"> = getDb(),
) {
  return summarize(records, viewer, false, db)
}

// Custom links live under their owner's handle (@<handle>/<name>), so a new handle moves them with
// it and the old addresses stop working, like renaming a single link does.
//
// The handle comes from the account row, locked, and every custom link of the owner's that sits
// under any other handle moves to it. The handle a session remembers can be stale: two renames
// from two tabs both remember the first handle, and the second would find nothing to move and
// leave the links under the middle handle, which anyone may claim next. Whichever rename runs
// last reads the final handle, so the links always end up under it.
export async function moveCustomLinks(ownerId: string) {
  const purged = await getDb().transaction(async (tx) => {
    const [account] = await tx
      .select({ username: user.username })
      .from(user)
      .where(eq(user.id, ownerId))
      .for("update")
    const handle = account?.username
    if (!handle) return []
    const stranded = await tx
      .select({ id: pasteTable.id, slug: pasteTable.slug })
      .from(pasteTable)
      .where(
        and(
          eq(pasteTable.ownerId, ownerId),
          like(pasteTable.slug, "@%/%"),
          not(like(pasteTable.slug, `@${handle.replace(/[\\%_]/g, "\\$&")}/%`)),
        ),
      )
      .for("update")
    const slugs: string[] = []
    for (const link of stranded) {
      const slug = customLink(handle, link.slug.slice(link.slug.indexOf("/") + 1))
      // Two old handles can hold the same name; the first keeps it and the other stays put.
      const [taken] = await tx
        .select({ id: pasteTable.id })
        .from(pasteTable)
        .where(eq(pasteTable.slug, slug))
      if (taken) continue
      await tx.update(pasteTable).set({ slug }).where(eq(pasteTable.id, link.id))
      slugs.push(link.slug, slug)
    }
    return slugs
  })
  // Both the old links and the new ones, which may hold a cached "not found".
  purgeEdgeCache(purged)
  return purged.length / 2
}

// Whether `handle` can give a paste the link `slug`. Keeping the paste's current link (`except`)
// is always allowed, including a top-level link made before links moved under handles. A new link has to be a
// custom link under `handle`.
export async function isSlugAvailable(
  slug: string,
  handle: string | null | undefined,
  except?: string,
) {
  if (slug === except) return true
  if (!isCustomLink(slug, handle)) return false
  return !(await findRecord(slug, true))
}

// The hash a save stores for its password field. Keep and remove both hash nothing: the
// mutation keeps the stored hash for keep (lib/pastes/password-intent.ts).
async function hashedPassword(field: PasswordField) {
  const intent = passwordIntent(field)
  return intent.kind === "set" ? hashPassword(intent.password) : null
}

export async function createPaste(input: PasteInput, invites: ShareInvite[] = []) {
  const data = parsePasteInput(input)
  const actor = { kind: "session", userId: await requireViewerId() } as const
  const passwordHash = await hashedPassword(data.password)
  const saved = await getDb().transaction((tx) =>
    createPasteRecord(tx, { kind: "editor", actor, input: data, passwordHash, invites }),
  )
  return { slug: saved.slug }
}

export async function updatePaste(
  slug: string,
  input: PasteInput,
  message: string,
  options: UpdateOptions = {},
): Promise<UpdateResult | null> {
  const data = parsePasteInput(input)
  const actor = { kind: "session", userId: await requireViewerId() } as const
  const passwordHash = await hashedPassword(data.password)
  const result = await getDb().transaction((tx) =>
    replacePaste(
      tx,
      { slug },
      { kind: "editor", actor, input: data, passwordHash, message, options },
    ),
  )
  if (!result || "conflict" in result) return result
  return {
    slug: result.slug,
    version: result.version,
    expiresAt: result.expiresAt,
    hasPassword: result.hasPassword,
  }
}

export async function sealRevision(slug: string, message: string): Promise<boolean> {
  const actor = { kind: "session", userId: await requireViewerId() } as const
  return getDb().transaction((tx) => sealPasteRevision(tx, actor, { slug }, message))
}

export async function restoreRevision(slug: string, revisionId: number): Promise<RestoreResult> {
  const actor = { kind: "session", userId: await requireViewerId() } as const
  return getDb().transaction((tx) => restorePasteRevision(tx, actor, { slug }, revisionId))
}

export async function updateSharing(slug: string, input: SharingInput) {
  const actor = { kind: "session", userId: await requireViewerId() } as const
  const result = await getDb().transaction((tx) => changePasteSharing(tx, actor, { slug }, input))
  return result ? { slug: result.slug } : null
}

export async function setStarred(slug: string, starred: boolean) {
  const viewer = await requireViewerId()
  const record = await findRecord(slug)
  if (!record) return

  const db = getDb()
  if (starred) {
    // Starring a paste you can't open would put its title in your list. Quietly do nothing, as
    // for a paste that doesn't exist. Taking a star off is always allowed.
    if (!(await viewerMayRead(record, viewer))) return
    await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(pasteTable)
        .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
        .for("update")
      if (!locked || !(await viewerMayRead(locked, viewer, tx))) return
      await tx
        .insert(pasteStar)
        .values({ userId: viewer, pasteId: record.id })
        .onConflictDoNothing()
    })
  } else {
    await db
      .delete(pasteStar)
      .where(and(eq(pasteStar.userId, viewer), eq(pasteStar.pasteId, record.id)))
  }
}

// Changes only the title; the paste keeps its place in the "recent" order.
export async function renamePaste(slug: string, title: string) {
  const record = await findOwned(slug)
  if (!record || record.deletedAt) return
  await getDb()
    .update(pasteTable)
    .set({ title, version: sql`${pasteTable.version} + 1` })
    .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
  purgeEdgeCache([record.slug])
}

// Validate membership while holding the same account lock as collection deletion.
export async function setPasteCollection(slug: string, collection: string | null) {
  const actor = { kind: "session", userId: await requireViewerId() } as const
  await getDb().transaction((tx) => setPasteCollectionRecord(tx, actor, { slug }, collection))
}

export async function trashPaste(slug: string) {
  const actor = { kind: "session", userId: await requireViewerId() } as const
  await getDb().transaction((tx) => trashPasteRecord(tx, actor, { slug }))
}

// False when the paste is gone for good (or was never the viewer's), so Undo can say so. A paste
// past its time in the trash counts as gone even before the purge job deletes it. A burned paste
// comes back private with burn after read off (see `restoredFields`), and for its owner only: the
// people it was shared with were invited to its single read, which is spent, so their invites go.
//
// What Restore writes depends on whether the paste was burned, so it is decided from the row as
// locked here. A row read before the lock can be a trashed paste that another Restore and a
// reveal have since turned into a burned one, and restoring that with the trashed fields would
// leave it live with burn after read still on, open for a second read.
export async function restorePaste(slug: string) {
  const record = await findOwned(slug)
  if (!record) return false
  if (!record.deletedAt) return true
  return getDb().transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(pasteTable)
      .where(
        and(allowedPaste(), eq(pasteTable.id, record.id), eq(pasteTable.ownerId, record.ownerId)),
      )
      .for("update")
    if (!locked) return false
    if (!locked.deletedAt) return true
    if (locked.deletedAt.getTime() < Date.now() - TRASH_DAYS * DAY) return false
    await tx
      .update(pasteTable)
      .set({ ...restoredFields(locked), version: sql`${pasteTable.version} + 1` })
      .where(eq(pasteTable.id, locked.id))
    if (locked.burnedAt) await tx.delete(pasteShare).where(eq(pasteShare.pasteId, locked.id))
    await queueScreening(tx, locked.id)
    purgeEdgeCache([locked.slug])
    return true
  })
}

export async function deleteForever(slug: string) {
  const record = await findOwned(slug, true)
  if (!record?.deletedAt) return
  // A paste under a legal hold stays; the database would refuse to delete it anyway.
  await getDb()
    .delete(pasteTable)
    .where(and(eq(pasteTable.id, record.id), isNull(pasteTable.legalHoldCase)))
}

export async function emptyTrash() {
  const viewer = await requireViewerId()
  await getDb()
    .delete(pasteTable)
    .where(
      and(
        eq(pasteTable.ownerId, viewer),
        isNotNull(pasteTable.deletedAt),
        isNull(pasteTable.legalHoldCase),
      ),
    )
}

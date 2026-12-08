import "server-only"

import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import {
  pasteFile,
  pasteShare,
  paste as pasteTable,
  pasteViewDay,
  pasteVisit,
  user,
} from "@workspace/db/schema"
import { and, eq, sql } from "drizzle-orm"
import { headers as requestHeaders } from "next/headers"
import { cache } from "react"
import { runAfter } from "@/lib/after"
import { getDb } from "@/lib/db"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { recordAccountRead } from "@/lib/instance-activity"
import { recordNotifications } from "@/lib/notifications/record"
import { recordPasteEvent } from "./events"
import { isLive, liveWhere, openToAnyone } from "./lifecycle"
import { getCachedSharedSnapshot, setCachedSharedSnapshot } from "./read-cache"
import { recordExpired, viewerId } from "./records"
import {
  authorFromJoined,
  buildSharedMeta,
  canOpenLink,
  canOpenSnapshot,
  notLive,
  type PasteRecord,
  type SharedPageMeta,
  type Transaction,
  toSharedPaste,
  utcDay,
} from "./shared-access"
import type { PasteFile, SharedPaste } from "./types"

export type SharedRead =
  | { status: "ok"; paste: SharedPaste; owned: boolean; signedIn: boolean }
  | { status: "sealed"; owned: boolean; signedIn: boolean; encryptionKeyId: string | null }
  | { status: "locked"; owned: boolean; signedIn: boolean }
  | { status: "missing" }

type LockedDetailRow = {
  shared: boolean
  files: PasteFile[]
  authorId: string | null
  authorName: string | null
  authorUsername: string | null
  authorDisplayUsername: string | null
  authorImage: string | null
  authorCreatedAt: Date | null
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
  purgeEdgeCache([record.slug])
  await tx
    .insert(pasteViewDay)
    .values({ pasteId: record.id, day: utcDay(now.getTime()), views: 1 })
    .onConflictDoUpdate({
      target: [pasteViewDay.pasteId, pasteViewDay.day],
      set: { views: sql`${pasteViewDay.views} + 1` },
    })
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

async function resolveSharedView(
  row: Parameters<typeof canOpenSnapshot>[0] &
    Parameters<typeof toSharedPaste>[0] &
    Parameters<typeof buildSharedMeta>[0] & {
      authorId: string | null
      authorName: string | null
      authorUsername: string | null
      authorDisplayUsername: string | null
      authorImage: string | null
    },
  viewer: string | null,
): Promise<{ read: SharedRead; meta: SharedPageMeta }> {
  const owned = row.ownerId === viewer
  const signedIn = viewer !== null
  const [verdict, metaVerdict] = await Promise.all([
    canOpenSnapshot(row, viewer, true),
    canOpenSnapshot(row, viewer, false),
  ])
  const meta = buildSharedMeta(row, metaVerdict === "ok")
  if (verdict === "locked") return { read: { status: "locked", owned, signedIn }, meta }
  if (verdict === "missing") return { read: { status: "missing" }, meta }
  if (row.burnAfterRead) {
    return {
      read: { status: "sealed", owned, signedIn, encryptionKeyId: row.encryptionKeyId },
      meta,
    }
  }
  if (row.files.length === 0 || recordExpired(row)) {
    return { read: { status: "missing" }, meta: null }
  }
  return {
    read: {
      status: "ok",
      paste: toSharedPaste(row, row.files, authorFromJoined(row)),
      owned,
      signedIn,
    },
    meta,
  }
}

async function loadLockedDetail(
  tx: Transaction,
  record: PasteRecord,
  viewer: string | null,
  owned: boolean,
): Promise<LockedDetailRow> {
  const shareCheck =
    viewer && !owned
      ? sql`EXISTS (SELECT 1 FROM ${pasteShare} WHERE paste_id = ${record.id} AND user_id = ${viewer} AND left_at IS NULL)`
      : sql`false`
  const [detail] = await tx.execute<LockedDetailRow>(sql`
    SELECT
      ${shareCheck} AS shared,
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
      u.id AS "authorId",
      u.name AS "authorName",
      u.username AS "authorUsername",
      u.display_username AS "authorDisplayUsername",
      u.image AS "authorImage",
      u.created_at AS "authorCreatedAt"
    FROM (SELECT 1) AS _one
    LEFT JOIN ${user} u ON u.id = ${record.ownerId}
  `)
  return {
    shared: Boolean(detail?.shared),
    files: Array.isArray(detail?.files) ? detail.files : [],
    authorId: detail?.authorId ?? null,
    authorName: detail?.authorName ?? null,
    authorUsername: detail?.authorUsername ?? null,
    authorDisplayUsername: detail?.authorDisplayUsername ?? null,
    authorImage: detail?.authorImage ?? null,
    authorCreatedAt: detail?.authorCreatedAt ? new Date(detail.authorCreatedAt) : null,
  }
}

async function readLockedSharedVisit(
  slug: string,
  viewer: string | null,
): Promise<{ read: SharedRead; meta: SharedPageMeta; countedId?: string }> {
  const now = new Date()
  return getDb().transaction(async (tx) => {
    const [record] = await tx
      .select()
      .from(pasteTable)
      .where(and(allowedPaste(), eq(pasteTable.slug, slug)))
      .for("share")
    if (!record || !isLive(record)) return { read: { status: "missing" }, meta: null }
    const owned = record.ownerId === viewer
    const detail = await loadLockedDetail(tx, record, viewer, owned)
    const resolved = await resolveSharedView({ ...record, ...detail }, viewer)
    if (resolved.read.status !== "ok" || owned) return resolved
    await tx.insert(pasteVisit).values({
      pasteId: record.id,
      acceptedAt: now,
      day: utcDay(now.getTime()),
    })
    return { ...resolved, countedId: record.id }
  })
}

async function runSharedRead(slug: string, visit: boolean) {
  const viewer = await viewerId()
  if (!visit) {
    const row = await loadSharedSnapshot(slug, viewer)
    return row && isLive(row)
      ? resolveSharedView(row, viewer)
      : { read: { status: "missing" as const }, meta: null }
  }
  const result = await readLockedSharedVisit(slug, viewer)
  if (result.countedId) {
    const hdrs = await requestHeaders()
    const pasteId = result.countedId
    await runAfter(() => recordPasteEvent(pasteId, "view", hdrs))
  }
  if (viewer) recordAccountRead(viewer, "web")
  return { read: result.read, meta: result.meta }
}

export const readSharedRoute = cache(runSharedRead)

export async function readSharedPaste(
  slug: string,
  options: { visit?: boolean } = {},
): Promise<SharedRead> {
  return (await runSharedRead(slug, Boolean(options.visit))).read
}

async function loadRevealContent(tx: Transaction, record: PasteRecord) {
  const [files, [author]] = await Promise.all([
    tx
      .select({ name: pasteFile.name, language: pasteFile.language, content: pasteFile.content })
      .from(pasteFile)
      .where(and(allowedParent(pasteFile.pasteId), eq(pasteFile.pasteId, record.id)))
      .orderBy(pasteFile.position, pasteFile.id),
    tx.select().from(user).where(eq(user.id, record.ownerId)),
  ])
  return files.length === 0 || recordExpired(record) ? null : toSharedPaste(record, files, author)
}

export async function revealSharedPaste(
  slug: string,
): Promise<Exclude<SharedRead, { status: "sealed" }>> {
  const viewer = await viewerId()
  const result = await getDb().transaction(
    async (tx): Promise<Exclude<SharedRead, { status: "sealed" }> & { countedId?: string }> => {
      const record = await lockSharedRead(tx, slug)
      if (notLive(record)) return { status: "missing" }
      const verdict = await canOpenLink(record, viewer, tx, true)
      const owned = record.ownerId === viewer
      if (verdict === "locked") return { status: "locked", owned, signedIn: viewer !== null }
      if (verdict === "missing") return { status: "missing" }
      const paste = await loadRevealContent(tx, record)
      if (!paste) return { status: "missing" }
      if (record.burnAfterRead) {
        paste.views = (await claimBurn(tx, record, new Date(), owned)).views
      }
      return {
        status: "ok",
        paste,
        owned,
        signedIn: viewer !== null,
        ...(record.burnAfterRead ? { countedId: record.id } : {}),
      }
    },
  )
  const { countedId, ...read } = result
  if (countedId) await recordPasteEvent(countedId, "view")
  if (viewer && read.status === "ok") recordAccountRead(viewer, "web")
  return read
}

import "server-only"

import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteShare, pasteStar, user } from "@workspace/db/schema"
import { and, eq, isNotNull, isNull, like, not, sql } from "drizzle-orm"

import { invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { getDb } from "@/lib/db"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { queueScreening } from "@/lib/moderation/queue"
import { DAY } from "@/lib/time"

import { viewerMayRead } from "./app-read"
import { restoredFields } from "./lifecycle"
import { customLink, isCustomLink } from "./links"
import {
  changePasteSharing,
  createPasteRecord,
  replacePaste,
  restorePasteRevision,
  type RestoreResult,
  sealPasteRevision,
  setPasteCollectionRecord,
  trashPasteRecord,
  type UpdateOptions,
  type UpdateResult,
} from "./mutations"
import { type PasswordField, passwordIntent } from "./password-intent"
import { hashPassword } from "./passwords"
import { TRASH_DAYS } from "./purge"
import { findOwned, findRecord, requireViewerId } from "./records"
import { parsePasteInput } from "./schema"
import type { PasteInput, ShareInvite, SharingInput } from "./types"

async function sessionActor() {
  return { kind: "session", userId: await requireViewerId() } as const
}

async function hashedPassword(field: PasswordField) {
  const intent = passwordIntent(field)
  return intent.kind === "set" ? hashPassword(intent.password) : null
}

export async function purgeTrash(owner: string) {
  await getDb().execute(
    sql`DELETE FROM paste WHERE id IN (SELECT id FROM paste WHERE owner_id = ${owner} AND legal_hold_case IS NULL AND deleted_at < ${new Date(Date.now() - TRASH_DAYS * DAY).toISOString()} ORDER BY deleted_at, id LIMIT 500 FOR UPDATE SKIP LOCKED)`,
  )
}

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
  purgeEdgeCache(purged)
  if (purged.length > 0) invalidateOwnerApiCache(ownerId)
  return purged.length / 2
}

export async function isSlugAvailable(
  slug: string,
  handle: string | null | undefined,
  except?: string,
) {
  if (slug === except) return true
  if (!isCustomLink(slug, handle)) return false
  return !(await findRecord(slug, true))
}

export async function createPaste(input: PasteInput, invites: ShareInvite[] = []) {
  const data = parsePasteInput(input)
  const [actor, passwordHash] = await Promise.all([sessionActor(), hashedPassword(data.password)])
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
  const [actor, passwordHash] = await Promise.all([sessionActor(), hashedPassword(data.password)])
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
  const actor = await sessionActor()
  return getDb().transaction((tx) => sealPasteRevision(tx, actor, { slug }, message))
}

export async function restoreRevision(slug: string, revisionId: number): Promise<RestoreResult> {
  const actor = await sessionActor()
  return getDb().transaction((tx) => restorePasteRevision(tx, actor, { slug }, revisionId))
}

export async function updateSharing(slug: string, input: SharingInput) {
  const actor = await sessionActor()
  const result = await getDb().transaction((tx) => changePasteSharing(tx, actor, { slug }, input))
  return result ? { slug: result.slug } : null
}

export async function setStarred(slug: string, starred: boolean) {
  const viewer = await requireViewerId()
  const record = await findRecord(slug)
  if (!record) return
  const db = getDb()
  if (!starred) {
    await db
      .delete(pasteStar)
      .where(and(eq(pasteStar.userId, viewer), eq(pasteStar.pasteId, record.id)))
    return
  }
  if (!(await viewerMayRead(record, viewer))) return
  await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(pasteTable)
      .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
      .for("update")
    if (!locked || !(await viewerMayRead(locked, viewer, tx))) return
    await tx.insert(pasteStar).values({ userId: viewer, pasteId: record.id }).onConflictDoNothing()
  })
}

export async function renamePaste(slug: string, title: string) {
  const record = await findOwned(slug)
  if (!record || record.deletedAt) return
  await getDb()
    .update(pasteTable)
    .set({ title, version: sql`${pasteTable.version} + 1` })
    .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
  purgeEdgeCache([record.slug])
  invalidateOwnerApiCache(record.ownerId)
}

export async function setPasteCollection(slug: string, collection: string | null) {
  const actor = await sessionActor()
  await getDb().transaction((tx) => setPasteCollectionRecord(tx, actor, { slug }, collection))
}

export async function trashPaste(slug: string) {
  const actor = await sessionActor()
  await getDb().transaction((tx) => trashPasteRecord(tx, actor, { slug }))
}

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
    invalidateOwnerApiCache(locked.ownerId)
    return true
  })
}

export async function deleteForever(slug: string) {
  const record = await findOwned(slug, true)
  if (!record?.deletedAt) return
  await getDb()
    .delete(pasteTable)
    .where(and(eq(pasteTable.id, record.id), isNull(pasteTable.legalHoldCase)))
  purgeEdgeCache([record.slug])
  invalidateOwnerApiCache(record.ownerId)
}

export async function emptyTrash() {
  const viewer = await requireViewerId()
  const deleted = await getDb()
    .delete(pasteTable)
    .where(
      and(
        eq(pasteTable.ownerId, viewer),
        isNotNull(pasteTable.deletedAt),
        isNull(pasteTable.legalHoldCase),
      ),
    )
    .returning({ slug: pasteTable.slug })
  if (deleted.length > 0) {
    purgeEdgeCache(deleted.map((row) => row.slug))
    invalidateOwnerApiCache(viewer)
  }
}

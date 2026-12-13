import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import { pasteFile, pasteRevision, pasteShare, paste as pasteTable } from "@workspace/db/schema"
import { and, desc, eq, getTableColumns, isNull, lt, lte, or, sql } from "drizzle-orm"
import { invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { queueScreening } from "@/lib/moderation/queue"
import { enforceBudget, lockAccount, PasteBudgetError } from "./budget"
import { isLargeEdit } from "./edit-size"
import type { InsertedFile } from "./insert"
import { replacePasteFiles } from "./replace-files"
import { insertAndPruneRevision, snapshotOf } from "./snapshot"

export const REVISION_WINDOW_MS = 10 * 60_000

export type PasteTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0]
export type PasteKey = { id: string } | { slug: string }
export type PasteRecord = typeof pasteTable.$inferSelect
export type SessionActor = { kind: "session"; userId: string }
export type TokenActor = { kind: "token"; userId: string }
export type PasteActor = SessionActor | TokenActor

export type RestoreResult =
  | { ok: true; slug: string; version: number }
  | { ok: false; error: string }

export function keyWhere(key: PasteKey) {
  return "id" in key ? eq(pasteTable.id, key.id) : eq(pasteTable.slug, key.slug)
}

export function isRecordExpired(record: PasteRecord) {
  return record.expiresAt !== null && record.expiresAt.getTime() <= Date.now()
}

export function filesByteLength(files: Array<{ content: string }>) {
  return files.reduce((sum, file) => sum + Buffer.byteLength(file.content, "utf8"), 0)
}

const pasteColumns = getTableColumns(pasteTable)

const beforeFilesColumn = sql<(typeof pasteFile.$inferSelect)[]>`coalesce((
  SELECT json_agg(
    json_build_object(
      'id', f.id,
      'pasteId', f.paste_id,
      'position', f.position,
      'name', f.name,
      'language', f.language,
      'content', f.content,
      'startLine', f.start_line,
      'endLine', f.end_line
    ) ORDER BY f.position, f.id
  )
  FROM ${pasteFile} f
  WHERE f.paste_id = ${pasteTable}.id
), '[]'::json)`

async function lockContentRecord(tx: PasteTransaction, actor: PasteActor, key: PasteKey) {
  if (actor.kind === "token") {
    // Token actors may only mutate their own pastes, so lock the account directly and load both
    // the paste row and its current files in a single locked query.
    await lockAccount(tx, actor.userId)
    const [row] = await tx
      .select({ ...pasteColumns, beforeFiles: beforeFilesColumn })
      .from(pasteTable)
      .where(and(keyWhere(key), eq(pasteTable.ownerId, actor.userId), allowedPaste()))
      .for("update")
    return row ?? null
  }
  const [identity] = await tx
    .select({ id: pasteTable.id, ownerId: pasteTable.ownerId })
    .from(pasteTable)
    .where(and(keyWhere(key), allowedPaste()))
  if (!identity) return null
  await lockAccount(tx, identity.ownerId)
  const [row] = await tx
    .select({ ...pasteColumns, beforeFiles: beforeFilesColumn })
    .from(pasteTable)
    .where(and(eq(pasteTable.id, identity.id), allowedPaste()))
    .for("update")
  return row ?? null
}

export async function lockEditable(tx: PasteTransaction, actor: PasteActor, key: PasteKey) {
  const locked = await lockContentRecord(tx, actor, key)
  if (!locked || locked.deletedAt || locked.encryptionKeyId) return null
  const { beforeFiles, ...record } = locked
  if (record.ownerId === actor.userId) {
    return actor.kind === "token" && isRecordExpired(record)
      ? null
      : { record, beforeFiles, owned: true }
  }
  if (actor.kind === "token" || isRecordExpired(record) || record.burnAfterRead) return null
  const [share] = await tx
    .select({ access: pasteShare.access })
    .from(pasteShare)
    .where(
      and(
        allowedParent(pasteShare.pasteId),
        eq(pasteShare.pasteId, record.id),
        eq(pasteShare.userId, actor.userId),
        isNull(pasteShare.leftAt),
      ),
    )
  return share?.access === "edit" ? { record, beforeFiles, owned: false } : null
}

export async function writeBatchedRevision(options: {
  tx: PasteTransaction
  recordId: string
  title: string
  description: string
  message: string
  batch: boolean
  before: (typeof pasteFile.$inferSelect)[]
  files: InsertedFile[]
  stamp: Date
  now: Date
}) {
  const { tx, recordId, title, description, message, batch, before, files, stamp, now } = options
  const [latest] = batch
    ? await tx
        .select()
        .from(pasteRevision)
        .where(and(allowedParent(pasteRevision.pasteId), eq(pasteRevision.pasteId, recordId)))
        .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
        .limit(1)
    : []
  const snapshot = snapshotOf({ title, description }, files)
  const canBatch =
    batch &&
    latest?.message === message &&
    !latest.sealed &&
    now.getTime() - latest.createdAt.getTime() < REVISION_WINDOW_MS &&
    !isLargeEdit(before, files)
  if (canBatch && latest) {
    await tx.update(pasteRevision).set({ snapshot }).where(eq(pasteRevision.id, latest.id))
    return
  }
  await insertAndPruneRevision(tx, { pasteId: recordId, message, snapshot, createdAt: stamp })
}

export async function sealPasteRevision(
  tx: PasteTransaction,
  actor: SessionActor,
  key: PasteKey,
  message: string,
): Promise<boolean> {
  const editable = await lockEditable(tx, actor, key)
  if (!editable) return false
  const [latest] = await tx
    .select({ id: pasteRevision.id, message: pasteRevision.message })
    .from(pasteRevision)
    .where(eq(pasteRevision.pasteId, editable.record.id))
    .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
    .limit(1)
  if (latest?.message === message) {
    await tx.update(pasteRevision).set({ sealed: true }).where(eq(pasteRevision.id, latest.id))
  }
  return true
}

async function loadRestorableTarget(tx: PasteTransaction, pasteId: string, revisionId: number) {
  const samePaste = and(allowedParent(pasteRevision.pasteId), eq(pasteRevision.pasteId, pasteId))
  const [[target], [newest]] = await Promise.all([
    tx
      .select()
      .from(pasteRevision)
      .where(and(eq(pasteRevision.id, revisionId), samePaste)),
    tx
      .select({ id: pasteRevision.id })
      .from(pasteRevision)
      .where(samePaste)
      .orderBy(desc(pasteRevision.createdAt), desc(pasteRevision.id))
      .limit(1),
  ])
  if (!target?.snapshot || target.snapshot.files.length === 0) {
    return { ok: false as const, error: "That version can't be restored." }
  }
  if (newest?.id === target.id) {
    return { ok: false as const, error: "That is the current version." }
  }
  const [position] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(pasteRevision)
    .where(
      and(
        samePaste,
        or(
          lt(pasteRevision.createdAt, target.createdAt),
          and(eq(pasteRevision.createdAt, target.createdAt), lte(pasteRevision.id, target.id)),
        ),
      ),
    )
  return { ok: true as const, snapshot: target.snapshot, revisionNumber: position?.count ?? 0 }
}

export async function restorePasteRevision(
  tx: PasteTransaction,
  actor: SessionActor,
  key: PasteKey,
  revisionId: number,
): Promise<RestoreResult> {
  const editable = await lockEditable(tx, actor, key)
  if (!editable) return { ok: false, error: "That paste no longer exists." }
  const { record, beforeFiles } = editable
  const loaded = await loadRestorableTarget(tx, record.id, revisionId)
  if (!loaded.ok) return loaded
  const { snapshot, revisionNumber } = loaded
  const bytes = filesByteLength(snapshot.files)
  try {
    await enforceBudget(tx, record.ownerId, bytes, {
      id: record.id,
      accountLocked: true,
      existingBytes: record.bytes,
    })
  } catch (error) {
    if (error instanceof PasteBudgetError) return { ok: false, error: error.message }
    throw error
  }
  const version = record.version + 1
  const stamp = new Date(Math.max(Date.now(), record.updatedAt.getTime() + 1))
  purgeEdgeCache([record.slug])
  invalidateOwnerApiCache(record.ownerId)
  await tx
    .update(pasteTable)
    .set({
      title: snapshot.title,
      description: snapshot.description,
      bytes,
      firstLanguage: snapshot.files[0]?.language ?? null,
      updatedAt: stamp,
      version: sql`${pasteTable.version} + 1`,
    })
    .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
  await replacePasteFiles(
    tx,
    record.id,
    snapshot.files.map((file) => ({
      name: file.name,
      language: file.language,
      content: file.content,
      startLine: file.startLine ?? null,
      endLine: file.endLine ?? null,
    })),
    beforeFiles,
  )
  await Promise.all([
    insertAndPruneRevision(tx, {
      pasteId: record.id,
      message: `Restored revision ${revisionNumber}`,
      snapshot,
      createdAt: stamp,
    }),
    queueScreening(tx, record.id),
  ])
  return { ok: true, slug: record.slug, version }
}

import "server-only"

import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import { type PasteSource, pasteFile, paste as pasteTable } from "@workspace/db/schema"
import { and, asc, eq, sql } from "drizzle-orm"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { activitySurface, recordAccountActivity } from "@/lib/instance-activity"
import { queueScreening } from "@/lib/moderation/queue"
import type { AgentClient } from "@/lib/onboarding"
import { enforceBudget } from "./budget"
import { type InsertedFile, insertPaste } from "./insert"
import { randomSlug, resolveExpiry } from "./links"
import { checkCollection, insertInitialInvites } from "./mutation-meta"
import {
  filesByteLength,
  lockEditable,
  type PasteKey,
  type PasteRecord,
  type PasteTransaction,
  type SessionActor,
  type TokenActor,
  writeBatchedRevision,
} from "./mutation-revisions"
import { passwordIntent } from "./password-intent"
import { replacePasteFiles } from "./replace-files"
import type { PasteInput, ShareInvite, Visibility } from "./types"

export {
  changePasteSharing,
  PasteCollectionError,
  setPasteCollectionRecord,
  trashPasteRecord,
} from "./mutation-meta"
export {
  type PasteKey,
  type PasteTransaction,
  REVISION_WINDOW_MS,
  type RestoreResult,
  restorePasteRevision,
  sealPasteRevision,
} from "./mutation-revisions"

export interface PasteOrigin {
  via: "api" | "mcp" | "cli"
  agent: AgentClient | null
}

interface CaptureData {
  title: string
  description: string
  files: InsertedFile[]
  visibility: Visibility
  collection: string | null
  tags: string[]
  source: PasteSource | null
}

export type CaptureReplacement = Pick<CaptureData, "title" | "files"> &
  Partial<Omit<CaptureData, "title" | "files">>

export interface UpdateOptions {
  expectedVersion?: number
  batchRevision?: boolean
}

export type UpdateResult =
  | { slug: string; version: number; expiresAt: number | null; hasPassword: boolean }
  | { conflict: true; version: number; slug: string }

type SavedUpdate = {
  id: string
  slug: string
  version: number
  expiresAt: number | null
  hasPassword: boolean
  record: PasteRecord
  files: InsertedFile[]
}
type MutationUpdateResult = SavedUpdate | { conflict: true; version: number; slug: string }

type CreateRequest =
  | {
      kind: "editor"
      actor: SessionActor
      input: PasteInput
      passwordHash: string | null
      invites: ShareInvite[]
    }
  | { kind: "capture"; actor: TokenActor; input: CaptureData; origin?: PasteOrigin }

type EditorReplaceRequest = {
  kind: "editor"
  actor: SessionActor
  input: PasteInput
  passwordHash: string | null
  message: string
  options: UpdateOptions
}
type CaptureReplaceRequest = { kind: "capture"; actor: TokenActor; input: CaptureReplacement }
type ReplaceRequest = EditorReplaceRequest | CaptureReplaceRequest

export async function createPasteRecord(tx: PasteTransaction, request: CreateRequest) {
  const owner = request.actor.userId
  const input = request.input
  const customSlug = request.kind === "editor" ? request.input.slug : ""
  const now = new Date()
  const id = crypto.randomUUID()
  const bytes = filesByteLength(input.files)
  await enforceBudget(tx, owner, bytes)
  await checkCollection(tx, owner, input.collection)
  const extra =
    request.kind === "editor"
      ? {
          passwordHash: request.passwordHash,
          burnAfterRead: request.input.burnAfterRead,
          encryptionKeyId: request.input.encryption?.keyId ?? null,
          expiresAt: resolveExpiry(request.input.expiry, null, now.getTime()),
        }
      : {
          tags: request.input.tags,
          source: request.input.source,
          createdVia: request.origin?.via ?? "api",
          createdByAgent: request.origin?.agent ?? null,
        }
  const slug = await insertPaste(
    tx,
    {
      id,
      slug: customSlug,
      ownerId: owner,
      title: input.title,
      description: input.description,
      bytes,
      visibility: input.visibility,
      collection: input.collection,
      files: input.files,
      createdAt: now,
      ...extra,
    },
    customSlug ? undefined : { generateSlug: randomSlug },
  )
  const via = request.kind === "editor" ? "web" : (request.origin?.via ?? "api")
  await Promise.all([
    request.kind === "editor" ? insertInitialInvites(tx, id, owner, request.invites) : null,
    recordAccountActivity(tx, owner, "creates", via, now),
    queueScreening(tx, id),
  ])
  purgeEdgeCache([slug])
  return { id, slug, createdAt: now }
}

function buildCaptureUpdate(record: PasteRecord, input: CaptureReplacement, now: Date) {
  const patch = {
    title: input.title,
    description: input.description ?? record.description,
    bytes: filesByteLength(input.files),
    firstLanguage: input.files[0]?.language ?? null,
    visibility: input.visibility ?? record.visibility,
    collection: input.collection === undefined ? record.collection : input.collection,
    tags: input.tags ?? record.tags,
    source: input.source === undefined ? record.source : input.source,
    updatedAt: now,
  }
  return {
    slug: record.slug,
    expiresAt: record.expiresAt,
    passwordHash: record.passwordHash,
    stamp: now,
    bytes: patch.bytes,
    description: patch.description,
    fields: { ...patch, version: sql`${pasteTable.version} + 1` },
    merged: (version: number): PasteRecord => ({ ...record, ...patch, version }),
  }
}

function buildEditorUpdate(
  record: PasteRecord,
  request: EditorReplaceRequest,
  owned: boolean,
  now: Date,
) {
  const { input } = request
  const slug = owned ? input.slug || record.slug : record.slug
  const passwordHash =
    owned && passwordIntent(input.password).kind !== "keep"
      ? request.passwordHash
      : record.passwordHash
  const expiresAt = owned
    ? resolveExpiry(input.expiry, record.expiresAt, now.getTime())
    : record.expiresAt
  const stamp = new Date(Math.max(now.getTime(), record.updatedAt.getTime() + 1))
  const patch = {
    title: input.title,
    description: input.description,
    bytes: filesByteLength(input.files),
    firstLanguage: input.files[0]?.language ?? null,
    ...(owned
      ? {
          slug,
          visibility: input.visibility,
          passwordHash,
          burnAfterRead: input.burnAfterRead,
          collection: input.collection,
          expiresAt,
        }
      : {}),
    updatedAt: stamp,
  }
  return {
    slug,
    expiresAt,
    passwordHash,
    stamp,
    bytes: patch.bytes,
    description: input.description,
    fields: { ...patch, version: sql`${pasteTable.version} + 1` },
    merged: (version: number): PasteRecord => ({ ...record, ...patch, version }),
  }
}

function resolveReplacementFiles(
  request: ReplaceRequest,
  before: (typeof pasteFile.$inferSelect)[],
): InsertedFile[] {
  if (request.kind === "capture") return request.input.files
  return request.input.files.map((file) => {
    const prev = before.find((old) => old.name === file.name && old.content === file.content)
    return { ...file, startLine: prev?.startLine ?? null, endLine: prev?.endLine ?? null }
  })
}

async function checkReplaceCollection(
  tx: PasteTransaction,
  ownerId: string,
  request: ReplaceRequest,
  owned: boolean,
) {
  if (request.kind === "editor" && owned) {
    await checkCollection(tx, ownerId, request.input.collection)
  } else if (request.kind === "capture" && request.input.collection !== undefined) {
    await checkCollection(tx, ownerId, request.input.collection)
  }
}

export async function replacePaste(
  tx: PasteTransaction,
  key: PasteKey,
  request: ReplaceRequest,
): Promise<MutationUpdateResult | null> {
  const editable = await lockEditable(tx, request.actor, key)
  if (!editable) return null
  const { record, owned } = editable
  const now = new Date()
  await checkReplaceCollection(tx, record.ownerId, request, owned)
  const next =
    request.kind === "capture"
      ? buildCaptureUpdate(record, request.input, now)
      : buildEditorUpdate(record, request, owned, now)
  await enforceBudget(tx, record.ownerId, next.bytes, {
    id: record.id,
    accountLocked: true,
    existingBytes: record.bytes,
  })
  const expectedVersion = request.kind === "editor" ? request.options.expectedVersion : undefined
  const [[changed], before] = await Promise.all([
    tx
      .update(pasteTable)
      .set(next.fields)
      .where(
        and(
          allowedPaste(),
          eq(pasteTable.id, record.id),
          expectedVersion === undefined ? undefined : eq(pasteTable.version, expectedVersion),
        ),
      )
      .returning({ version: pasteTable.version }),
    tx
      .select()
      .from(pasteFile)
      .where(and(allowedParent(pasteFile.pasteId), eq(pasteFile.pasteId, record.id)))
      .orderBy(asc(pasteFile.position), asc(pasteFile.id)),
  ])
  if (!changed) return { conflict: true, version: record.version, slug: record.slug }
  purgeEdgeCache([record.slug, next.slug])
  const files = resolveReplacementFiles(request, before)
  await replacePasteFiles(tx, record.id, files, before)
  const surface = request.kind === "editor" ? "web" : (activitySurface.getStore() ?? "api")
  await Promise.all([
    writeBatchedRevision({
      tx,
      recordId: record.id,
      title: request.input.title,
      description: next.description,
      message: request.kind === "editor" ? request.message : "Edited via API",
      batch: request.kind === "editor" && Boolean(request.options.batchRevision),
      before,
      files,
      stamp: next.stamp,
      now,
    }),
    recordAccountActivity(tx, request.actor.userId, "edits", surface, now),
    queueScreening(tx, record.id),
  ])
  return {
    id: record.id,
    slug: next.slug,
    version: changed.version,
    expiresAt: next.expiresAt?.getTime() ?? null,
    hasPassword: next.passwordHash !== null,
    record: next.merged(changed.version),
    files,
  }
}

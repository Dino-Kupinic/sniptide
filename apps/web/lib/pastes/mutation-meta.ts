import "server-only"

import { allowedPaste } from "@workspace/db/moderation"
import { collection, paste as pasteTable, pasteShare, user } from "@workspace/db/schema"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"

import { invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { queueScreening } from "@/lib/moderation/queue"

import { lockAccount } from "./budget"
import { resolveExpiry } from "./links"
import {
  isRecordExpired,
  keyWhere,
  type PasteActor,
  type PasteKey,
  type PasteTransaction,
} from "./mutation-revisions"
import { hashPassword } from "./passwords"
import type { ShareInvite, SharingInput } from "./types"

export async function insertInitialInvites(
  tx: PasteTransaction,
  pasteId: string,
  owner: string,
  invites: ShareInvite[],
) {
  const wanted = new Map(
    invites.filter((invite) => invite.userId !== owner).map((i) => [i.userId, i.access]),
  )
  if (!wanted.size) return
  const people = await tx
    .select({ id: user.id })
    .from(user)
    .where(inArray(user.id, [...wanted.keys()]))
  if (!people.length) return
  const now = new Date()
  await tx.insert(pasteShare).values(
    people.map((person) => ({
      pasteId,
      userId: person.id,
      access: wanted.get(person.id) ?? "view",
      createdAt: now,
    })),
  )
}

export class PasteCollectionError extends Error {
  constructor() {
    super("That collection doesn't exist. Create it in Sniptide first.")
  }
}

export async function checkCollection(tx: PasteTransaction, owner: string, slug: string | null) {
  if (!slug) return
  const [found] = await tx
    .select({ id: collection.id })
    .from(collection)
    .where(and(eq(collection.ownerId, owner), eq(collection.slug, slug)))
  if (!found) throw new PasteCollectionError()
}

async function lockOwnedPasteRow(
  tx: PasteTransaction,
  actor: PasteActor,
  key: PasteKey,
  includeRestricted = false,
) {
  const [record] = await tx
    .select()
    .from(pasteTable)
    .where(
      and(
        keyWhere(key),
        eq(pasteTable.ownerId, actor.userId),
        includeRestricted ? undefined : allowedPaste(),
        actor.kind === "token"
          ? and(isNull(pasteTable.deletedAt), isNull(pasteTable.encryptionKeyId))
          : undefined,
      ),
    )
    .for("update")
  return record ?? null
}

export async function setPasteCollectionRecord(
  tx: PasteTransaction,
  actor: PasteActor,
  key: PasteKey,
  collectionSlug: string | null,
) {
  await lockAccount(tx, actor.userId)
  const record = await lockOwnedPasteRow(tx, actor, key)
  if (!record || record.deletedAt) return
  await checkCollection(tx, actor.userId, collectionSlug)
  await tx
    .update(pasteTable)
    .set({ collection: collectionSlug, version: sql`${pasteTable.version} + 1` })
    .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
  invalidateOwnerApiCache(actor.userId)
}

async function resolveSharingPassword(password: string | null | undefined) {
  if (password === undefined) return undefined
  return password ? hashPassword(password) : null
}

export async function changePasteSharing(
  tx: PasteTransaction,
  actor: PasteActor,
  key: PasteKey,
  input: SharingInput,
) {
  const { expiry, password, ...rest } = input
  const passwordHash = await resolveSharingPassword(password)
  const record = await lockOwnedPasteRow(tx, actor, key)
  if (!record || record.deletedAt || (actor.kind === "token" && isRecordExpired(record))) {
    return null
  }
  if (record.encryptionKeyId && rest.visibility === "public") delete rest.visibility
  const [changed] = await tx
    .update(pasteTable)
    .set({
      ...rest,
      version: sql`${pasteTable.version} + 1`,
      ...(passwordHash !== undefined ? { passwordHash } : {}),
      ...(expiry ? { expiresAt: resolveExpiry(expiry, record.expiresAt, Date.now()) } : {}),
    })
    .where(and(allowedPaste(), eq(pasteTable.id, record.id)))
    .returning({ id: pasteTable.id, slug: pasteTable.slug })
  if (changed) {
    await queueScreening(tx, changed.id)
    purgeEdgeCache([changed.slug])
    invalidateOwnerApiCache(record.ownerId)
  }
  return changed ?? null
}

export async function trashPasteRecord(tx: PasteTransaction, actor: PasteActor, key: PasteKey) {
  const record = await lockOwnedPasteRow(tx, actor, key, actor.kind === "session")
  if (!record || (actor.kind === "token" && record.deletedAt)) return null
  if (record.deletedAt) return { id: record.id, slug: record.slug }
  await tx
    .update(pasteTable)
    .set({ deletedAt: new Date(), version: sql`${pasteTable.version} + 1` })
    .where(eq(pasteTable.id, record.id))
  purgeEdgeCache([record.slug])
  invalidateOwnerApiCache(record.ownerId)
  return { id: record.id, slug: record.slug }
}

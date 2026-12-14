import "server-only"

import type { Database } from "@workspace/db"
import { allowedPaste } from "@workspace/db/moderation"
import { collection as collectionTable, paste as pasteTable, user } from "@workspace/db/schema"
import { and, eq, inArray, isNull, max, sql } from "drizzle-orm"
import { cache } from "react"

import { invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { getSession } from "@/lib/auth"
import { getDb } from "@/lib/db"
import { lockAccount } from "@/lib/pastes/budget"

import {
  type Collection,
  type CollectionIcon,
  defaultHue,
  type Hue,
  HUES,
  ICONS,
  MAX_COLLECTIONS,
} from "./types"

async function viewerId() {
  return (await getSession())?.user.id ?? null
}

async function requireViewerId() {
  const id = await viewerId()
  if (!id) throw new Error("Sign in to change collections.")
  return id
}

export function slugify(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")
  return slug || "collection"
}

function toCollection(row: {
  slug: string
  name: string
  icon: string
  hue: string
  pasteCount: number
  updatedAt?: Date | null
}): Collection {
  const icon = ICONS.find((candidate) => candidate === row.icon) ?? ICONS[0]
  const hue = HUES.find((candidate) => candidate === row.hue) ?? "blue"
  return {
    slug: row.slug,
    name: row.name,
    icon,
    hue,
    pasteCount: row.pasteCount,
    updatedAt: row.updatedAt?.getTime() ?? null,
  }
}

export const listCollections = cache(async (): Promise<Collection[]> => {
  const viewer = await viewerId()
  return viewer ? collectionsOf(viewer) : []
})

export async function collectionsOf(owner: string): Promise<Collection[]> {
  const rows = await getDb()
    .select({
      slug: collectionTable.slug,
      name: collectionTable.name,
      icon: collectionTable.icon,
      hue: collectionTable.hue,
      pasteCount: sql<number>`count(${pasteTable.id})::int`,
      updatedAt: max(pasteTable.updatedAt),
    })
    .from(collectionTable)
    .leftJoin(
      pasteTable,
      and(
        allowedPaste(),
        eq(pasteTable.ownerId, collectionTable.ownerId),
        eq(pasteTable.collection, collectionTable.slug),
        isNull(pasteTable.deletedAt),
      ),
    )
    .where(eq(collectionTable.ownerId, owner))
    .groupBy(collectionTable.id)
    .orderBy(collectionTable.createdAt, collectionTable.id)
  return rows.map(toCollection)
}

export async function getCollection(slug: string) {
  return (await listCollections()).find((candidate) => candidate.slug === slug) ?? null
}

export async function collectionExists(slug: string) {
  const viewer = await viewerId()
  if (!viewer) return false
  const [row] = await getDb()
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(and(eq(collectionTable.ownerId, viewer), eq(collectionTable.slug, slug)))
  return Boolean(row)
}

export type CollectionResult =
  | { status: "ok"; collection: Collection }
  | { status: "duplicate" }
  | { status: "limit" }
  | { status: "missing" }

function sameName(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0
}

export async function createCollection(
  name: string,
  look?: { icon: CollectionIcon; hue: Hue },
): Promise<CollectionResult> {
  return createCollectionFor(await requireViewerId(), name, look)
}

export async function createCollectionFor(
  owner: string,
  name: string,
  look?: { icon: CollectionIcon; hue: Hue },
  transaction?: Parameters<Parameters<Database["transaction"]>[0]>[0],
): Promise<CollectionResult> {
  const create = async (
    tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  ): Promise<CollectionResult> => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("update")
    const existing = await tx
      .select({ slug: collectionTable.slug, name: collectionTable.name })
      .from(collectionTable)
      .where(eq(collectionTable.ownerId, owner))
    if (existing.length >= MAX_COLLECTIONS) return { status: "limit" }
    if (existing.some((row) => sameName(row.name, name))) return { status: "duplicate" }

    const base = slugify(name)
    const taken = new Set(existing.map((row) => row.slug))
    const { icon, hue } = look ?? { icon: "square" as const, hue: defaultHue(existing.length) }
    for (let attempt = 1; attempt <= MAX_COLLECTIONS + 1; attempt++) {
      const slug = attempt === 1 ? base : `${base.slice(0, 36)}-${attempt}`
      if (taken.has(slug)) continue
      const [row] = await tx
        .insert(collectionTable)
        .values({ ownerId: owner, slug, name, icon, hue })
        .onConflictDoNothing()
        .returning()
      if (row) {
        invalidateOwnerApiCache(owner)
        return { status: "ok", collection: toCollection({ ...row, pasteCount: 0 }) }
      }
    }
    return { status: "duplicate" }
  }
  return transaction ? create(transaction) : getDb().transaction(create)
}

export async function renameCollection(
  slug: string,
  name: string,
  look?: { icon: CollectionIcon; hue: Hue },
): Promise<CollectionResult> {
  const owner = await requireViewerId()
  return getDb().transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("update")
    const all = await tx
      .select({ slug: collectionTable.slug, name: collectionTable.name })
      .from(collectionTable)
      .where(eq(collectionTable.ownerId, owner))
    if (!all.some((row) => row.slug === slug)) return { status: "missing" }
    if (all.some((row) => row.slug !== slug && sameName(row.name, name))) {
      return { status: "duplicate" }
    }
    const [row] = await tx
      .update(collectionTable)
      .set({ name, ...look })
      .where(and(eq(collectionTable.ownerId, owner), eq(collectionTable.slug, slug)))
      .returning()
    if (!row) return { status: "missing" }
    const [count] = await tx
      .select({ value: sql<number>`count(*)::int` })
      .from(pasteTable)
      .where(
        and(
          allowedPaste(),
          eq(pasteTable.ownerId, owner),
          eq(pasteTable.collection, slug),
          isNull(pasteTable.deletedAt),
        ),
      )
    invalidateOwnerApiCache(owner)
    return { status: "ok", collection: toCollection({ ...row, pasteCount: count?.value ?? 0 }) }
  })
}

export async function setCollectionIcon(slug: string, icon: CollectionIcon, hue: Hue) {
  const owner = await requireViewerId()
  await getDb()
    .update(collectionTable)
    .set({ icon, hue })
    .where(and(eq(collectionTable.ownerId, owner), eq(collectionTable.slug, slug)))
  invalidateOwnerApiCache(owner)
}

export interface CollectionSnapshot {
  slug: string
  name: string
  icon: CollectionIcon
  hue: Hue

  createdAt: number

  pastes: string[]
}

export async function deleteCollection(slug: string): Promise<CollectionSnapshot | null> {
  const owner = await requireViewerId()
  return getDb().transaction(async (tx) => {
    await lockAccount(tx, owner)
    const [row] = await tx
      .select()
      .from(collectionTable)
      .where(and(eq(collectionTable.ownerId, owner), eq(collectionTable.slug, slug)))
    if (!row) return null
    const pastes = await tx
      .update(pasteTable)
      .set({ collection: null, version: sql`${pasteTable.version} + 1` })
      .where(and(eq(pasteTable.ownerId, owner), eq(pasteTable.collection, slug)))
      .returning({ slug: pasteTable.slug, moderationState: pasteTable.moderationState })
    await tx
      .delete(collectionTable)
      .where(and(eq(collectionTable.ownerId, owner), eq(collectionTable.slug, slug)))
    invalidateOwnerApiCache(owner)
    const { icon, hue } = toCollection({ ...row, pasteCount: 0 })
    return {
      slug: row.slug,
      name: row.name,
      icon,
      hue,
      createdAt: row.createdAt.getTime(),
      pastes: pastes
        .filter((paste) => paste.moderationState === "allowed")
        .map((paste) => paste.slug),
    }
  })
}

export type RestoreResult = { status: "ok" } | { status: "duplicate" | "limit" | "taken" }

export async function restoreCollection(snapshot: CollectionSnapshot): Promise<RestoreResult> {
  const owner = await requireViewerId()
  return getDb().transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("update")
    const existing = await tx
      .select({ slug: collectionTable.slug, name: collectionTable.name })
      .from(collectionTable)
      .where(eq(collectionTable.ownerId, owner))
    if (existing.length >= MAX_COLLECTIONS) return { status: "limit" }
    if (existing.some((row) => row.slug === snapshot.slug)) return { status: "taken" }
    if (existing.some((row) => sameName(row.name, snapshot.name))) return { status: "duplicate" }

    await tx.insert(collectionTable).values({
      ownerId: owner,
      slug: snapshot.slug,
      name: snapshot.name,
      icon: snapshot.icon,
      hue: snapshot.hue,
      createdAt: new Date(snapshot.createdAt),
    })
    if (snapshot.pastes.length > 0) {
      await tx
        .update(pasteTable)
        .set({ collection: snapshot.slug, version: sql`${pasteTable.version} + 1` })
        .where(
          and(
            allowedPaste(),
            eq(pasteTable.ownerId, owner),
            isNull(pasteTable.collection),
            inArray(pasteTable.slug, snapshot.pastes),
          ),
        )
    }
    invalidateOwnerApiCache(owner)
    return { status: "ok" }
  })
}

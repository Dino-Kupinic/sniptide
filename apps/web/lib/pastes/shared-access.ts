import "server-only"

import type { Database } from "@workspace/db"
import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable } from "@workspace/db/schema"
import { and, eq, inArray, isNull } from "drizzle-orm"
import { cookies } from "next/headers"
import { cache } from "react"

import { getDb } from "@/lib/db"
import { initials } from "@/lib/format"
import { DAY } from "@/lib/time"

import { isLive, liveWhere, openToAnyone } from "./lifecycle"
import type { PastePreview } from "./preview"
import { findRecord, ms } from "./records"
import { isSharedWith } from "./shares"
import type { PasteFile, Person, SharedPaste } from "./types"
import { unlockCookieName, unlockToken, verifyUnlockToken } from "./unlock"

export type PasteRecord = typeof pasteTable.$inferSelect
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]
export type AccessVerdict = "ok" | "locked" | "missing"

export type AuthorRow = {
  id: string
  name: string
  username: string | null
  displayUsername: string | null
  image: string | null
}

export type SharedPageMeta =
  | { kind: "preview"; preview: PastePreview }
  | { kind: "meta"; title: string; visibility: PasteRecord["visibility"]; ownerCreatedAt: Date }
  | null

export function utcDay(time: number) {
  return Math.floor(time / DAY)
}

export function notLive(record: PasteRecord | null): record is null {
  return !record || !isLive(record)
}

export async function findLiveRecord(slug: string) {
  const record = await findRecord(slug)
  return record && isLive(record) ? record : null
}

export const findSharedRecord = cache(findLiveRecord)

export async function canOpenSnapshot(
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
): Promise<AccessVerdict> {
  const owned = record.ownerId === viewer
  if (owned && (record.visibility === "private" || !asVisitor)) return "ok"
  if (!owned && record.shared && (!record.burnAfterRead || asVisitor)) return "ok"
  if (record.visibility === "private") return "missing"
  if (!record.passwordHash) return "ok"
  const cookie = (await cookies()).get(unlockCookieName(record.slug))?.value
  return verifyUnlockToken(cookie, await unlockToken(record.slug, record.passwordHash))
    ? "ok"
    : "locked"
}

export async function canOpenLink(
  record: PasteRecord,
  viewer: string | null,
  db: Pick<Database, "select"> = getDb(),
  asVisitor = false,
): Promise<AccessVerdict> {
  const owned = record.ownerId === viewer
  const shared = !owned && (await isSharedWith(record, viewer, db, asVisitor))
  return canOpenSnapshot({ ...record, shared }, viewer, asVisitor)
}

export function pasteAuthor(author: AuthorRow | null | undefined, fallbackId = "unknown"): Person {
  if (!author) {
    return {
      name: "Unknown",
      username: "unknown",
      handle: null,
      initials: "?",
      id: fallbackId,
      image: null,
    }
  }
  return {
    name: author.name,
    username: author.displayUsername ?? author.username ?? author.name,
    handle: author.username,
    initials: initials(author.name),
    id: author.id,
    image: author.image,
  }
}

export function authorFromJoined(row: {
  authorId?: string | null
  authorName?: string | null
  authorUsername?: string | null
  authorDisplayUsername?: string | null
  authorImage?: string | null
}): AuthorRow | null {
  if (!row.authorId) return null
  return {
    id: row.authorId,
    name: row.authorName ?? "Unknown",
    username: row.authorUsername ?? null,
    displayUsername: row.authorDisplayUsername ?? null,
    image: row.authorImage ?? null,
  }
}

export function toSharedPaste(
  row: Pick<
    PasteRecord,
    | "slug"
    | "title"
    | "updatedAt"
    | "expiresAt"
    | "views"
    | "burnAfterRead"
    | "allowRaw"
    | "markdownView"
    | "encryptionKeyId"
  >,
  files: PasteFile[],
  author: AuthorRow | null | undefined,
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
    markdownView: row.markdownView,
    encryptionKeyId: row.encryptionKeyId,
  }
}

export function buildSharedMeta(
  row: Pick<
    PasteRecord,
    "slug" | "title" | "visibility" | "passwordHash" | "burnAfterRead" | "encryptionKeyId"
  > & { authorCreatedAt: Date | null; files: PasteFile[] },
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

export function publicPasteWhere(slug: string) {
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

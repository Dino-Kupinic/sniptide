import "server-only"

import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteFile, pasteShare, pasteVisit, user } from "@workspace/db/schema"
import { and, eq, sql } from "drizzle-orm"
import { headers as requestHeaders } from "next/headers"
import { cache } from "react"

import { runAfter } from "@/lib/after"
import { getDb } from "@/lib/db"
import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"

import { recordPasteEvent } from "./events"
import { isHumanVisit } from "./hit"
import { isLive, liveWhere, openToAnyone } from "./lifecycle"
import type { PastePreview } from "./preview"
import {
  getCachedRaw,
  getCachedSharedSnapshot,
  setCachedRaw,
  setCachedSharedSnapshot,
} from "./read-cache"
import { findOwned, ms, recordExpired, viewerId } from "./records"
import {
  authorFromJoined,
  canOpenLink,
  canOpenSnapshot,
  findLiveRecord,
  findSharedRecord,
  notLive,
  pasteAuthor,
  publicPasteWhere,
  toSharedPaste,
  utcDay,
} from "./shared-access"
import type { MarkdownView, PasteFile, SharedPaste } from "./types"

export type RawRead =
  | { status: "ok"; file: PasteFile; cacheable: boolean; expiresAt: number | null }
  | { status: "missing" }
  | { status: "locked" }
  | { status: "forbidden" }

const sharedAccess = cache(async (slug: string) => {
  const record = await findSharedRecord(slug)
  if (!record) return { status: "missing" as const }
  const viewer = await viewerId()
  const verdict = await canOpenLink(record, viewer)
  if (verdict !== "ok") return { status: verdict }
  return { status: "ok" as const, record, viewer, owned: record.ownerId === viewer }
})

async function queryRawRow(slug: string, name: string | null, viewer: string | null) {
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
  return row ?? null
}

async function resolveRawViewer(directHeaders: Headers | undefined) {
  const hasSessionCookie = (directHeaders?.get("cookie") ?? "").includes("session_token=")
  return directHeaders && !hasSessionCookie ? null : viewerId()
}

async function queueRawEvent(pasteId: string, directHeaders: Headers | undefined) {
  const hdrs = directHeaders ?? (await requestHeaders())
  await runAfter(() => recordPasteEvent(pasteId, "raw", hdrs))
}

function isRawForbidden(
  row: { encryptionKeyId: string | null; burnAfterRead: boolean; allowRaw: boolean },
  owned: boolean,
) {
  return Boolean(row.encryptionKeyId) || (!owned && (row.burnAfterRead || !row.allowRaw))
}

const rawInFlight = new Map<string, ReturnType<typeof queryRawRow>>()

function queryRawCoalesced(slug: string, name: string | null, viewer: string | null) {
  if (viewer !== null || !isProductionCacheEnabled()) return queryRawRow(slug, name, viewer)
  const key = `${slug}\0${name ?? ""}`
  const existing = rawInFlight.get(key)
  if (existing !== undefined) return existing
  const work = queryRawRow(slug, name, null).finally(() => rawInFlight.delete(key))
  if (rawInFlight.size < 256) rawInFlight.set(key, work)
  return work
}

export async function readRawFile(
  slug: string,
  name: string | null,
  incomingHeaders?: Headers,
): Promise<RawRead> {
  const directHeaders = isProductionCacheEnabled() ? incomingHeaders : undefined
  const viewer = await resolveRawViewer(directHeaders)
  const cached = viewer === null ? getCachedRaw(slug, name) : null
  if (cached) {
    await queueRawEvent(cached.id, directHeaders)
    return { status: "ok", file: cached.file, cacheable: true, expiresAt: cached.pasteExpiresAt }
  }
  const row = await queryRawCoalesced(slug, name, viewer)
  if (!row || !isLive(row)) return { status: "missing" }
  const verdict = await canOpenSnapshot(row, viewer, false)
  if (verdict !== "ok") return { status: verdict }
  const owned = row.ownerId === viewer
  if (isRawForbidden(row, owned)) return { status: "forbidden" }
  if (!row.file || recordExpired(row)) return { status: "missing" }
  const cacheable = viewer === null && openToAnyone(row) && row.allowRaw
  const expiresAt = ms(row.expiresAt)
  if (cacheable) {
    setCachedRaw(slug, name, { id: row.id, file: row.file, pasteExpiresAt: expiresAt })
  }
  if (!owned) await queueRawEvent(row.id, directHeaders)
  return { status: "ok", file: row.file, cacheable, expiresAt }
}

export async function recordCopy(slug: string) {
  const access = await sharedAccess(slug)
  if (access.status === "ok" && !access.owned) await recordPasteEvent(access.record.id, "copy")
}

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

function cacheEmbedSnapshot(
  slug: string,
  row: {
    paste: {
      id: string
      slug: string
      ownerId: string
      title: string
      visibility: "public" | "unlisted" | "private"
      updatedAt: Date
      expiresAt: Date | null
      views: number
      allowRaw: boolean
      markdownView: MarkdownView
    }
    author: {
      id: string
      name: string
      username: string | null
      displayUsername: string | null
      image: string | null
      createdAt: Date
    } | null
  },
  files: PasteFile[],
) {
  if (files.length === 0 || recordExpired(row.paste)) return
  setCachedSharedSnapshot(slug, {
    ...row.paste,
    passwordHash: null,
    burnAfterRead: false,
    encryptionKeyId: null,
    deletedAt: null,
    burnedAt: null,
    authorId: row.author?.id ?? null,
    authorName: row.author?.name ?? null,
    authorUsername: row.author?.username ?? null,
    authorDisplayUsername: row.author?.displayUsername ?? null,
    authorImage: row.author?.image ?? null,
    authorCreatedAt: row.author?.createdAt ?? null,
    shared: false,
    files,
  })
}

export const readEmbedPaste = cache(async (slug: string): Promise<SharedPaste | null> => {
  const cached = getCachedSharedSnapshot(slug)
  if (cached && !cached.encryptionKeyId && !recordExpired(cached)) {
    return toSharedPaste(cached, cached.files, authorFromJoined(cached))
  }
  const rows = await getDb()
    .select({
      paste: {
        id: pasteTable.id,
        slug: pasteTable.slug,
        ownerId: pasteTable.ownerId,
        title: pasteTable.title,
        visibility: pasteTable.visibility,
        updatedAt: pasteTable.updatedAt,
        expiresAt: pasteTable.expiresAt,
        views: pasteTable.views,
        allowRaw: pasteTable.allowRaw,
        markdownView: pasteTable.markdownView,
      },
      file: { name: pasteFile.name, language: pasteFile.language, content: pasteFile.content },
      author: {
        id: user.id,
        name: user.name,
        username: user.username,
        displayUsername: user.displayUsername,
        image: user.image,
        createdAt: user.createdAt,
      },
    })
    .from(pasteTable)
    .leftJoin(pasteFile, eq(pasteFile.pasteId, pasteTable.id))
    .leftJoin(user, eq(user.id, pasteTable.ownerId))
    .where(publicPasteWhere(slug))
    .orderBy(pasteFile.position, pasteFile.id)
  const [first] = rows
  if (!first) return null
  const files = rows.flatMap(({ file }) => (file ? [file] : []))
  cacheEmbedSnapshot(slug, first, files)
  return {
    ...first.paste,
    files,
    author: pasteAuthor(first.author),
    updatedAt: ms(first.paste.updatedAt),
    expiresAt: ms(first.paste.expiresAt),
    burnAfterRead: false,
    encryptionKeyId: null,
  }
})

export async function readWebhookPaste(slug: string) {
  const record = await findOwned(slug)
  if (notLive(record) || !openToAnyone(record)) return null
  return { slug: record.slug, title: record.title, visibility: record.visibility }
}

export async function getUnlockHash(slug: string) {
  const record = await findLiveRecord(slug)
  return record && record.visibility !== "private" ? record.passwordHash : null
}

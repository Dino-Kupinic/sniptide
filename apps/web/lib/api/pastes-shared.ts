import "server-only"

import type { ApiPaste, CodeFile as ApiFile } from "@sniptide/contracts"
import type { Database } from "@workspace/db"
import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteFile } from "@workspace/db/schema"
import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm"

import { liveWhere } from "@/lib/pastes/lifecycle"
import { getSiteOrigin, getSiteOriginFromHeaders } from "@/lib/site"

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type PasteRecord = typeof pasteTable.$inferSelect
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

export async function shareOrigin(headers?: Headers) {
  if (headers && process.env.NODE_ENV !== "test") return getSiteOriginFromHeaders(headers).origin
  return (await getSiteOrigin()).origin
}

export function pasteKey(idOrSlug: string) {
  return UUID.test(idOrSlug) ? { id: idOrSlug } : { slug: idOrSlug }
}

export function toApiFile(file: {
  name: string
  language: string
  content: string
  startLine: number | null
  endLine: number | null
}): ApiFile {
  return {
    name: file.name,
    language: file.language,
    content: file.content,
    ...(file.startLine !== null && file.endLine !== null
      ? { lines: { start: file.startLine, end: file.endLine } }
      : {}),
  }
}

export function toSummaryFields(record: PasteRecord, origin: string): Omit<ApiPaste, "files"> {
  return {
    id: record.id,
    slug: record.slug,
    url: `${origin}/${record.slug}`,
    title: record.title,
    description: record.description,
    visibility: record.visibility,
    collection: record.collection,
    tags: record.tags,
    source: record.source ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    expiresAt: record.expiresAt?.toISOString() ?? null,
  }
}

export async function withFiles(
  records: PasteRecord[],
  db: Transaction,
  origin: string,
): Promise<ApiPaste[]> {
  if (records.length === 0) return []
  const files = await db
    .select()
    .from(pasteFile)
    .where(
      and(
        allowedParent(pasteFile.pasteId),
        inArray(
          pasteFile.pasteId,
          records.map((record) => record.id),
        ),
      ),
    )
    .orderBy(asc(pasteFile.position), asc(pasteFile.id))
  const byPaste = new Map<string, ApiFile[]>()
  for (const file of files) {
    const group = byPaste.get(file.pasteId) ?? []
    group.push(toApiFile(file))
    byPaste.set(file.pasteId, group)
  }
  return records.flatMap((record) => {
    const group = byPaste.get(record.id)
    return group ? [{ ...toSummaryFields(record, origin), files: group }] : []
  })
}

export function liveOwned(owner: string): SQL {
  return and(
    allowedPaste(),
    eq(pasteTable.ownerId, owner),
    liveWhere(),
    isNull(pasteTable.encryptionKeyId),
  ) as SQL
}

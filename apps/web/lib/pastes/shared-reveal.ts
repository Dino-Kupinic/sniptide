import "server-only"

import { allowedParent, allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteFile, pasteViewDay, user } from "@workspace/db/schema"
import { and, eq, sql } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { purgeEdgeCache } from "@/lib/edge-cache-purge"
import { recordAccountRead } from "@/lib/instance-activity"
import { recordNotifications } from "@/lib/notifications/record"

import { recordPasteEvent } from "./events"
import { recordExpired, viewerId } from "./records"
import {
  canOpenLink,
  notLive,
  type PasteRecord,
  toSharedPaste,
  type Transaction,
  utcDay,
} from "./shared-access"
import type { SharedRead } from "./shared-read"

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

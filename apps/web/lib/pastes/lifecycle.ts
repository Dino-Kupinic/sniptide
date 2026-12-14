import { paste as pasteTable } from "@workspace/db/schema"
import { and, gt, isNull, or } from "drizzle-orm"

export type PasteState = "live" | "expired" | "trashed" | "burned"

type LifecycleFields = {
  deletedAt: Date | null
  burnedAt: Date | null
  expiresAt: Date | null
}

export function pasteState(record: LifecycleFields, now = Date.now()): PasteState {
  if (record.deletedAt) return record.burnedAt ? "burned" : "trashed"
  if (record.expiresAt !== null && record.expiresAt.getTime() <= now) return "expired"
  return "live"
}

export function isLive(record: LifecycleFields, now = Date.now()) {
  return pasteState(record, now) === "live"
}

export function unexpiredWhere(now = new Date()) {
  return or(isNull(pasteTable.expiresAt), gt(pasteTable.expiresAt, now))
}

export function liveWhere(now = new Date()) {
  return and(isNull(pasteTable.deletedAt), unexpiredWhere(now))
}

export function openToAnyone(record: {
  visibility: "public" | "unlisted" | "private"
  passwordHash: string | null
  burnAfterRead: boolean
  encryptionKeyId: string | null
}) {
  return (
    record.visibility !== "private" &&
    !record.passwordHash &&
    !record.burnAfterRead &&
    !record.encryptionKeyId
  )
}

export function restoredFields(record: Pick<LifecycleFields, "burnedAt">) {
  return record.burnedAt
    ? {
        deletedAt: null,
        burnedAt: null,
        burnAfterRead: false,
        visibility: "private" as const,
      }
    : { deletedAt: null }
}

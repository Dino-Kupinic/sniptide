import "server-only"
import type { Database } from "@workspace/db"
import { allowedPaste } from "@workspace/db/moderation"
import { accountUsage, paste, user } from "@workspace/db/schema"
import { and, eq, sql } from "drizzle-orm"
import { cache } from "react"

import { getSession } from "@/lib/auth"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]
export class PasteBudgetError extends Error {}
// The limits from ACCOUNT_STORAGE_BYTES and ACCOUNT_PASTE_LIMIT; null means no limit.
export function accountBudget() {
  return getConfig().accountLimits
}
export const storageUsage = cache(async () => {
  const owner = (await getSession())?.user.id
  const limit = accountBudget()
  if (!owner) return { bytes: 0, pastes: 0, limit }
  const [row] = await getDb()
    .select({
      bytes: sql<number>`coalesce(sum(${paste.bytes}), 0)::float8`,
      pastes: sql<number>`count(*)::int`,
    })
    .from(paste)
    .where(and(allowedPaste(), eq(paste.ownerId, owner)))
  return { bytes: row?.bytes ?? 0, pastes: row?.pastes ?? 0, limit }
})
// Serialize account budgets before paste rows. Key-share locks from invite notification foreign
// keys must remain compatible, because invites already hold the paste row.
export async function lockAccount(tx: Transaction, owner: string) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("no key update")
}

export interface BudgetEditContext {
  id: string
  accountLocked?: boolean
  existingBytes?: number
}

async function readExistingBytes(tx: Transaction, edit: BudgetEditContext | undefined) {
  if (!edit) return 0
  if (edit.existingBytes !== undefined) return edit.existingBytes
  const [row] = await tx.select({ bytes: paste.bytes }).from(paste).where(eq(paste.id, edit.id))
  return row?.bytes ?? 0
}

// Trash still occupies storage. Deletion can only reduce usage, and an over-budget account
// may still shrink a paste.
export async function enforceBudget(
  tx: Transaction,
  owner: string,
  bytes: number,
  editing?: string | BudgetEditContext,
) {
  const edit = typeof editing === "string" ? { id: editing } : editing
  if (!edit?.accountLocked) await lockAccount(tx, owner)
  const limit = accountBudget()
  if (limit.bytes === null && limit.pastes === null) return
  // Shrinking or same-size edits cannot violate either paste count or storage byte limits.
  if (edit && edit.existingBytes !== undefined && bytes <= edit.existingBytes) return
  // The trigger-kept totals, which count trash too. They are read in a statement of their own,
  // after the lock: a statement that waited for the lock would still see the totals from before
  // the wait. Summing the account's pastes instead would read every one of them on each write.
  const [usage] = await tx
    .select({ bytes: accountUsage.storageBytes, pastes: accountUsage.pasteCount })
    .from(accountUsage)
    .where(eq(accountUsage.ownerId, owner))
  if (!usage) throw new Error("Account usage is missing.")
  const delta = bytes - (await readExistingBytes(tx, edit))
  if (!edit && limit.pastes !== null && usage.pastes >= limit.pastes)
    throw new PasteBudgetError(
      "You've reached your paste limit. Permanently delete some pastes to create another.",
    )
  if (limit.bytes !== null && delta > 0 && usage.bytes + delta > limit.bytes)
    throw new PasteBudgetError(
      "You've reached your storage limit. Permanently delete some pastes or reduce their size.",
    )
}

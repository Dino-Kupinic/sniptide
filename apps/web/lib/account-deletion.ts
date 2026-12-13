import "server-only"

import { forgetAccount } from "@/lib/broadcasts/subscription"
import { purgeAccountPastes } from "@/lib/edge-cache-purge"
import { announceAuthRevoke } from "@/lib/live/changes"

// Runs just before Better Auth deletes an account. Both steps run even when one fails, and
// @workspace/auth logs the failure and goes on with the deletion the person asked for.
export async function beforeAccountDelete(deleted: { id: string; email: string }) {
  void announceAuthRevoke(`u:${deleted.id}`)
  const results = await Promise.allSettled([forgetAccount(deleted), purgeAccountPastes(deleted.id)])
  const failed = results.find((result) => result.status === "rejected")
  if (failed) throw failed.reason
}

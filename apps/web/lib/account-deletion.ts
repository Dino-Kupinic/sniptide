import "server-only"

import { forgetAccount } from "@/lib/broadcasts/subscription"
import { purgeAccountPastes } from "@/lib/edge-cache-purge"
import { announceAuthRevoke } from "@/lib/live/changes"

export async function beforeAccountDelete(deleted: { id: string; email: string }) {
  void announceAuthRevoke(`u:${deleted.id}`)
  const results = await Promise.allSettled([forgetAccount(deleted), purgeAccountPastes(deleted.id)])
  const failed = results.find((result) => result.status === "rejected")
  if (failed) throw failed.reason
}

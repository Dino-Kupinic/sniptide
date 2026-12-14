import type { Database } from "@workspace/db"
import { broadcastSubscription, user } from "@workspace/db/schema"
import { type ContactSync, type ResendClient, syncContact } from "@workspace/email/resend"
import { type TopicIds, topicSubscriptions } from "@workspace/email/topics"
import { eq } from "drizzle-orm"

export type BackfillReport = Record<ContactSync | "subscriptions" | "unverified" | "failed", number>

export async function backfillSegment({
  db,
  resend,
  topicIds,
  dryRun,
  onError = (userId, error) =>
    console.error(`Account ${userId} failed:`, error instanceof Error ? error.message : error),
}: {
  db: Database
  resend: ResendClient
  topicIds: TopicIds | undefined
  dryRun: boolean
  onError?: (userId: string, error: unknown) => void
}): Promise<BackfillReport> {
  const report: BackfillReport = {
    subscriptions: 0,
    unverified: 0,
    created: 0,
    added: 0,
    present: 0,
    unsubscribed: 0,
    failed: 0,
  }
  const rows = await db
    .select({
      userId: broadcastSubscription.userId,
      topics: broadcastSubscription.topics,
      email: user.email,
      emailVerified: user.emailVerified,
    })
    .from(broadcastSubscription)
    .innerJoin(user, eq(user.id, broadcastSubscription.userId))
    .orderBy(broadcastSubscription.createdAt)
  report.subscriptions = rows.length

  for (const row of rows) {
    if (!row.emailVerified) {
      report.unverified++
      continue
    }
    try {
      const outcome = await syncContact(
        resend,
        row.email,
        topicSubscriptions(topicIds, row.topics),
        { dryRun },
      )
      report[outcome]++
      if (dryRun) continue
      if (outcome === "unsubscribed") {
        await db.delete(broadcastSubscription).where(eq(broadcastSubscription.userId, row.userId))
      } else {
        await db
          .update(broadcastSubscription)
          .set({ email: row.email, syncedAt: new Date() })
          .where(eq(broadcastSubscription.userId, row.userId))
      }
    } catch (error) {
      report.failed++
      onError(row.userId, error)
    }
  }
  return report
}

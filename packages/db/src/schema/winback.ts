// Win-back emails: one row per account and step, written before the email goes out so two
// instances never send the same step twice. A failed send deletes its row, so the next run retries.
// The rows also measure the sequence: compare each sent_at with the account's later sessions.
import { index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core"

import { user } from "./auth"

export const winbackEmail = pgTable(
  "winback_email",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // "views" (day 2), "question" (day 7) or "dormant" (30 days without activity).
    step: text("step").notNull(),
    // Which version of the step went out, such as "expiring" for a dormant email that led with a
    // paste about to expire.
    variant: text("variant").notNull().default("default"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.step] }),
    index("winback_email_sent_idx").on(t.sentAt),
  ],
)

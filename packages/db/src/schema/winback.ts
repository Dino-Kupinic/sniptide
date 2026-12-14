import { index, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core"

import { user } from "./auth"

export const winbackEmail = pgTable(
  "winback_email",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),

    step: text("step").notNull(),

    variant: text("variant").notNull().default("default"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.step] }),
    index("winback_email_sent_idx").on(t.sentAt),
  ],
)

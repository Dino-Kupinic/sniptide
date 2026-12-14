import { pgTable, text, timestamp } from "drizzle-orm/pg-core"

import { user } from "./auth"

export const onboarding = pgTable("onboarding", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),

  source: text("source").notNull(),

  useCase: text("use_case"),
  answeredAt: timestamp("answered_at", { withTimezone: true }).notNull().defaultNow(),

  tourSeenAt: timestamp("tour_seen_at", { withTimezone: true }),
})

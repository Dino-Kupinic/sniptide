import { bigint, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core"

export const rateLimit = pgTable(
  "rate_limit",
  {
    key: text("key").primaryKey(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
    count: integer("count").notNull(),
  },
  (table) => [index("rate_limit_window_idx").on(table.windowStart)],
)

export const authRateLimit = pgTable(
  "auth_rate_limit",
  {
    id: text("id").primaryKey(),
    key: text("key").notNull().unique(),
    count: integer("count").notNull(),

    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  (table) => [index("auth_rate_limit_window_idx").on(table.lastRequest)],
)

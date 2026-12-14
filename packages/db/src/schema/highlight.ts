import { index, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"

export const highlightCache = pgTable(
  "highlight_cache",
  {
    key: text("key").primaryKey(),

    runs: jsonb("runs").$type<number[][]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("highlight_cache_created_idx").on(table.createdAt)],
)

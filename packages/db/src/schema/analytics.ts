import {
  bigserial,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { paste } from "./pastes"

export const eventKind = pgEnum("event_kind", ["view", "raw", "copy"])
export const breakdownDimension = pgEnum("breakdown_dimension", ["referrer", "country", "device"])

export const analyticsSalt = pgTable("analytics_salt", {
  day: integer("day").primaryKey(),
  salt: text("salt").notNull(),
})

export const analyticsRollup = pgTable("analytics_rollup", {
  id: integer("id").primaryKey(),
  finalizedDay: integer("finalized_day").notNull(),
})

export const pasteEvent = pgTable(
  "paste_event",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    kind: eventKind("kind").notNull(),

    visitor: text("visitor").notNull(),

    referrer: text("referrer"),

    country: text("country"),

    device: text("device").notNull(),
  },
  (table) => [
    index("paste_event_at_idx").on(table.at),
    index("paste_event_paste_idx").on(table.pasteId, table.at),
  ],
)

export const pasteStatsDay = pgTable(
  "paste_stats_day",
  {
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    day: integer("day").notNull(),
    views: integer("views").notNull().default(0),
    uniques: integer("uniques").notNull().default(0),
    raw: integer("raw").notNull().default(0),
    copies: integer("copies").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.pasteId, table.day] }),
    index("paste_stats_day_retention_idx").on(table.day, table.pasteId),
  ],
)

export const pasteBreakdownDay = pgTable(
  "paste_breakdown_day",
  {
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    day: integer("day").notNull(),
    dimension: breakdownDimension("dimension").notNull(),
    key: text("key").notNull(),
    hits: integer("hits").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.pasteId, table.day, table.dimension, table.key] }),
    index("paste_breakdown_day_retention_idx").on(table.day, table.pasteId),
  ],
)

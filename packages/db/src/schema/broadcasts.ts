import { sql } from "drizzle-orm"
import { bytea, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"

import { user } from "./auth"

export const broadcastSubscription = pgTable("broadcast_subscription", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  email: text("email").notNull(),

  topics: text("topics")
    .array()
    .notNull()
    .default(sql`ARRAY['update']::text[]`),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),

  syncedAt: timestamp("synced_at", { withTimezone: true }),
})

export const broadcast = pgTable("broadcast", {
  id: text("id").primaryKey(),

  kind: text("kind").notNull().default("update"),
  subject: text("subject").notNull().default(""),
  preview: text("preview").notNull().default(""),
  label: text("label").notNull().default(""),
  imageUrl: text("image_url"),
  body: text("body").notNull().default(""),

  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),

  sentAt: timestamp("sent_at", { withTimezone: true }),
  providerId: text("provider_id"),
  recipients: integer("recipients"),
})

export const broadcastImage = pgTable(
  "broadcast_image",
  {
    id: text("id").primaryKey(),
    broadcastId: text("broadcast_id")
      .notNull()
      .references(() => broadcast.id, { onDelete: "cascade" }),

    contentType: text("content_type").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("broadcast_image_broadcast_id_idx").on(table.broadcastId)],
)

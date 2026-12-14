import { sql } from "drizzle-orm"
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "./auth"
import { paste } from "./pastes"

export const notificationKind = pgEnum("notification_kind", [
  "shared",
  "burned",
  "expiring",
  "views",
])

export const notificationEmailStatus = pgEnum("notification_email_status", [
  "disabled",
  "pending",
  "sent",
  "skipped",
  "failed",
])

const time = (name: string) => timestamp(name, { withTimezone: true })

export const notification = pgTable(
  "notification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: notificationKind("kind").notNull(),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),

    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),

    count: integer("count"),

    dedupeKey: text("dedupe_key"),
    createdAt: time("created_at").notNull().defaultNow(),

    readAt: time("read_at"),
    inApp: boolean("in_app").notNull().default(true),
    emailStatus: notificationEmailStatus("email_status").notNull().default("disabled"),
    emailAttempts: integer("email_attempts").notNull().default(0),
    emailNextAttemptAt: time("email_next_attempt_at"),
    emailClaimToken: uuid("email_claim_token"),
    emailSentAt: time("email_sent_at"),
  },
  (table) => [
    index("notification_email_due_idx")
      .on(table.emailNextAttemptAt, table.id)
      .where(sql`${table.emailStatus} = 'pending'`),
    index("notification_user_idx").on(table.userId, table.createdAt.desc(), table.id),
    index("notification_unread_idx")
      .on(table.userId)
      .where(sql`${table.readAt} is null`),
    index("notification_paste_idx").on(table.pasteId),
    uniqueIndex("notification_dedupe_unique").on(table.userId, table.dedupeKey),
  ],
)

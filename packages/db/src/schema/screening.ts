import { sql } from "drizzle-orm"
import { bigint, index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core"

import { paste } from "./pastes"

const time = (name: string) => timestamp(name, { withTimezone: true })

export interface ScreeningResult {
  text: {
    provider: "openai" | "mistral"
    model: string
    flagged: string[]
    scores: Record<string, number>
  } | null
  links: { checked: number; unchecked: number; threats: string[] } | null
  spam: { score: number; reasons: string[] }
  action: "none" | "review" | "quarantine"
}

export const moderationScan = pgTable(
  "moderation_scan",
  {
    pasteId: uuid("paste_id")
      .primaryKey()
      .references(() => paste.id, { onDelete: "cascade" }),
    contentVersion: bigint("content_version", { mode: "number" }).notNull(),
    status: text("status", { enum: ["queued", "done", "failed"] })
      .notNull()
      .default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: time("next_attempt_at").notNull().defaultNow(),

    lastError: text("last_error"),
    policyVersion: text("policy_version"),
    result: jsonb("result").$type<ScreeningResult>(),

    queuedAt: time("queued_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("moderation_scan_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'queued'`),
  ],
)

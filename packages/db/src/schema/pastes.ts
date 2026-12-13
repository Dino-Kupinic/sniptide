// Pastes and everything hanging off them.
import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "./auth"
import { collection } from "./collections"

export const moderationState = pgEnum("moderation_state", [
  "pending",
  "allowed",
  "quarantined",
  "removed",
])

export const visibility = pgEnum("visibility", ["public", "unlisted", "private"])

// Where a paste was created: the web editor, the REST API, the MCP server or the CLI. Pastes made
// before this was recorded count as web.
export const pasteCreatedVia = pgEnum("paste_created_via", ["web", "api", "mcp", "cli"])

const time = (name: string) => timestamp(name, { withTimezone: true })

// Where captured code came from, recorded by the CLI (`sniptide push`). `dirty` marks code that
// differs from the recorded commit.
export interface PasteSource {
  repository: string | null
  commit: string | null
  dirty: boolean
}

// What a revision restores: the paste's title, description and files as they were when it was
// saved. Sharing settings, the link and the collection are not part of it.
export interface RevisionSnapshot {
  title: string
  description: string
  files: {
    name: string
    language: string
    content: string
    startLine?: number | null
    endLine?: number | null
  }[]
}

export const paste = pgTable(
  "paste",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    moderationState: moderationState("moderation_state").notNull().default("allowed"),
    moderationVersion: bigint("moderation_version", { mode: "number" }).notNull().default(0),
    // A legal hold: the case that requires this paste to be preserved, set and cleared only by the
    // host moderation commands (packages/db/src/moderation.ts). While it is set, a database trigger
    // refuses to delete the paste, whatever path asks: purge, trash, account deletion or SQL.
    legalHoldCase: uuid("legal_hold_case"),
    legalHoldAt: time("legal_hold_at"),
    // The public link (sniptide.com/<slug>). Can change on edit; everything else points at id.
    slug: text("slug").notNull(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    bytes: integer("bytes").notNull().default(0),
    firstLanguage: text("first_language"),
    visibility: visibility("visibility").notNull(),
    // scrypt hash ("salt:hash", hex), never the password itself.
    passwordHash: text("password_hash"),
    burnAfterRead: boolean("burn_after_read").notNull().default(false),
    // Set on an end-to-end encrypted paste: a public fingerprint of the key its files were
    // encrypted with in the browser. The key itself never reaches the server. The paste then has
    // one file whose content is the ciphertext envelope (@sniptide/contracts/encryption).
    encryptionKeyId: text("encryption_key_id"),
    allowRaw: boolean("allow_raw").notNull().default(true),
    collection: text("collection"),
    // Free-form labels for finding a paste again (`sniptide list --tag react`).
    tags: text("tags").array().notNull().default([]),
    source: jsonb("source").$type<PasteSource>(),
    views: integer("views").notNull().default(0),
    uniqueViews: integer("unique_views").notNull().default(0),
    // Reads with a personal API token (MCP read_snippet and fetch_collection, `sniptide pull`),
    // so the owner can see which snippets their agents actually use. Views don't include these.
    agentReads: integer("agent_reads").notNull().default(0),
    createdVia: pasteCreatedVia("created_via").notNull().default("web"),
    // The agent client that created it through an OAuth connection (claude_code, codex, cursor,
    // grok_bot or other), judged once from the client's name. Null for the web and for personal tokens.
    createdByAgent: text("created_by_agent"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
    version: bigint("version", { mode: "number" })
      .notNull()
      .default(sql`floor(extract(epoch from clock_timestamp()) * 1000)`),
    expiresAt: time("expires_at"),
    // Set while the paste is in the trash.
    deletedAt: time("deleted_at"),
    // Set when a burn-after-read paste was read, which also moves it to the trash. Restoring it
    // clears both and brings it back private with burn after read off, so the read stays single.
    burnedAt: time("burned_at"),
  },
  (table) => [
    foreignKey({
      name: "paste_owner_collection_fkey",
      columns: [table.ownerId, table.collection],
      foreignColumns: [collection.ownerId, collection.slug],
    }),
    uniqueIndex("paste_slug_unique").on(table.slug),
    index("paste_owner_idx").on(table.ownerId, table.updatedAt),
    index("paste_collection_idx").on(table.ownerId, table.collection, table.updatedAt, table.id),
    index("paste_api_updated_idx")
      .on(table.ownerId, table.updatedAt.desc().nullsFirst(), table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index("paste_api_collection_created_idx")
      .on(table.ownerId, table.collection, table.createdAt, table.id)
      .where(sql`${table.deletedAt} IS NULL`),
    index("paste_deleted_idx").on(table.deletedAt),
    index("paste_created_via_idx")
      .on(table.ownerId, table.createdAt)
      .where(sql`${table.createdVia} <> 'web'`),
    index("paste_expired_idx").on(table.expiresAt),
    index("paste_title_search_idx").using("gin", table.title.op("gin_trgm_ops")),
    index("paste_slug_search_idx").using("gin", table.slug.op("gin_trgm_ops")),
    index("paste_tags_idx").using("gin", table.tags),
    // A burned paste is in the trash: Restore clears both together (lib/pastes/lifecycle.ts).
    check(
      "paste_burned_in_trash",
      sql`${table.burnedAt} IS NULL OR ${table.deletedAt} IS NOT NULL`,
    ),
    // An encrypted paste would be listed and indexed without its key, so it is never public.
    check(
      "paste_encrypted_not_public",
      sql`${table.encryptionKeyId} IS NULL OR ${table.visibility} <> 'public'`,
    ),
    // A hold records its case and its time together, and holds only a withheld paste, so a held
    // paste never shows to anyone while it waits for the case.
    check(
      "paste_legal_hold_withheld",
      sql`(${table.legalHoldCase} IS NULL) = (${table.legalHoldAt} IS NULL) AND (${table.legalHoldCase} IS NULL OR ${table.moderationState} IN ('quarantined', 'removed'))`,
    ),
  ],
)

export const pasteFile = pgTable(
  "paste_file",
  {
    id: serial("id").primaryKey(),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    language: text("language").notNull(),
    content: text("content").notNull(),
    // The source lines a capture took, 1-based and inclusive. Null for a whole file.
    startLine: integer("start_line"),
    endLine: integer("end_line"),
  },
  (table) => [
    index("paste_file_paste_idx").on(table.pasteId, table.position),
    // Readers show a range only when both ends are set, so a capture sets both or neither.
    check(
      "paste_file_line_range",
      sql`(${table.startLine} IS NULL AND ${table.endLine} IS NULL) OR (${table.startLine} IS NOT NULL AND ${table.endLine} IS NOT NULL AND ${table.startLine} >= 1 AND ${table.endLine} >= ${table.startLine})`,
    ),
  ],
)

export const pasteRevision = pgTable(
  "paste_revision",
  {
    id: serial("id").primaryKey(),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    message: text("message").notNull(),
    // Set when the editor is closed with Done: the next edit starts a new revision instead of
    // folding into this one.
    sealed: boolean("sealed").notNull().default(false),
    // Null for revisions made before snapshots were kept and for ones pruned from a long history.
    snapshot: jsonb("snapshot").$type<RevisionSnapshot>(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("paste_revision_paste_idx").on(table.pasteId, table.createdAt)],
)

// Views per paste per UTC day (days since the epoch), for the charts.
export const pasteViewDay = pgTable(
  "paste_view_day",
  {
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    day: integer("day").notNull(),
    views: integer("views").notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.pasteId, table.day] }),
    index("paste_view_day_retention_idx").on(table.day, table.pasteId),
  ],
)

export const pasteVisit = pgTable(
  "paste_visit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    acceptedAt: time("accepted_at").notNull().defaultNow(),
    day: integer("day").notNull(),
  },
  (table) => [
    index("paste_visit_pending_idx").on(table.acceptedAt, table.id),
    index("paste_visit_paste_idx").on(table.pasteId),
  ],
)

export const pasteStar = pgTable(
  "paste_star",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.pasteId] }),
    index("paste_star_paste_idx").on(table.pasteId),
  ],
)

export const shareAccess = pgEnum("share_access", ["view", "edit"])

// A paste its owner invited another account to. Removing the row revokes access, whether the
// owner removes the person or the person leaves.
export const pasteShare = pgTable(
  "paste_share",
  {
    pasteId: uuid("paste_id")
      .notNull()
      .references(() => paste.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    access: shareAccess("access").notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    // When the person first opened it; null keeps it marked as new in Shared with me.
    seenAt: time("seen_at"),
    // When the person removed it from their Shared with me. The row stays so Undo is instant, but
    // a paste they left gives them no access; the owner inviting them again clears it.
    leftAt: time("left_at"),
  },
  (table) => [
    primaryKey({ columns: [table.pasteId, table.userId] }),
    index("paste_share_user_idx").on(table.userId, table.createdAt),
  ],
)

export const moderationEvent = pgTable(
  "moderation_event",
  {
    commandId: uuid("command_id").primaryKey(),
    fingerprint: text("fingerprint").notNull(),
    pasteId: uuid("paste_id").notNull(),
    actor: text("actor").notNull(),
    fromState: moderationState("from_state").notNull(),
    toState: moderationState("to_state").notNull(),
    reasonCode: text("reason_code").notNull(),
    caseReference: uuid("case_reference").notNull(),
    contentVersion: bigint("content_version", { mode: "number" }).notNull(),
    moderationVersion: bigint("moderation_version", { mode: "number" }).notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("moderation_event_paste_idx").on(table.pasteId, table.createdAt)],
)

// Legal holds and account suspensions, one row per decision, kept apart from the paste and the
// account so the record survives their deletion. Rows are append-only and carry no paste content.
export const safetyEvent = pgTable(
  "safety_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", {
      enum: ["hold_placed", "hold_released", "account_suspended", "account_reinstated"],
    }).notNull(),
    pasteId: uuid("paste_id"),
    userId: text("user_id"),
    actor: text("actor").notNull(),
    caseReference: uuid("case_reference").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("safety_event_paste_idx").on(table.pasteId, table.createdAt),
    index("safety_event_user_idx").on(table.userId, table.createdAt),
  ],
)

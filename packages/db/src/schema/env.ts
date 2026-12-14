import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

import { user } from "./auth"

const time = (name: string) => timestamp(name, { withTimezone: true })

export const envGroup = pgTable(
  "env_group",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),

    slug: text("slug").notNull(),
    project: text("project"),
    environment: text("environment", { enum: ["dev", "staging", "prod"] }),
    revision: integer("revision").notNull().default(0),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("env_group_owner_slug_unique").on(table.ownerId, table.slug),
    index("env_group_owner_idx").on(table.ownerId, table.updatedAt),
  ],
)

export const envVariable = pgTable(
  "env_variable",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => envGroup.id, { onDelete: "cascade" }),

    position: integer("position").notNull(),
    name: text("name").notNull(),

    value: text("value").notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.name] })],
)

export const envShare = pgTable(
  "env_share",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    groupId: uuid("group_id")
      .notNull()
      .references(() => envGroup.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    expiresAt: time("expires_at").notNull(),
    revokedAt: time("revoked_at"),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("env_share_group_idx").on(table.groupId)],
)

export const envMember = pgTable(
  "env_member",
  {
    groupId: uuid("group_id")
      .notNull()
      .references(() => envGroup.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["read", "write"] }).notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.userId] }),
    index("env_member_user_idx").on(table.userId),
  ],
)

export const ENV_AUDIT_ACTIONS = [
  "create",
  "edit",
  "delete",

  "read",

  "reveal",
  "link_create",
  "link_revoke",
  "grant",
  "revoke",
  "leave",
] as const

export interface EnvAuditDetail {
  variables?: string[]

  settings?: boolean

  person?: string
  personId?: string
  role?: "read" | "write"

  token?: string
}

export const envAudit = pgTable(
  "env_audit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").notNull(),
    groupSlug: text("group_slug").notNull(),
    action: text("action", { enum: ENV_AUDIT_ACTIONS }).notNull(),
    via: text("via", { enum: ["web", "token", "link"] }).notNull(),

    actorId: text("actor_id"),
    actor: text("actor"),
    detail: jsonb("detail").$type<EnvAuditDetail>().notNull().default({}),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("env_audit_owner_idx").on(table.ownerId, table.createdAt),
    index("env_audit_group_idx").on(table.groupId, table.createdAt),
  ],
)

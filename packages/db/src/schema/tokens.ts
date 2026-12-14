import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core"

import { user } from "./auth"
import { oauthClient } from "./oauth"

const time = (name: string) => timestamp(name, { withTimezone: true })

export const apiToken = pgTable(
  "api_token",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),

    prefix: text("prefix").notNull(),

    hash: text("hash").notNull(),

    scopes: text("scopes").array().notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
    lastUsedAt: time("last_used_at"),
    expiresAt: time("expires_at"),

    clientId: text("client_id").references(() => oauthClient.id, { onDelete: "cascade" }),
    refreshHash: text("refresh_hash"),
    refreshExpiresAt: time("refresh_expires_at"),

    previousRefreshHash: text("previous_refresh_hash"),
  },
  (table) => [
    uniqueIndex("api_token_hash_unique").on(table.hash),
    uniqueIndex("api_token_refresh_hash_unique").on(table.refreshHash),
    index("api_token_previous_refresh_hash_idx").on(table.previousRefreshHash),
    index("api_token_owner_idx").on(table.ownerId, table.createdAt),
  ],
)

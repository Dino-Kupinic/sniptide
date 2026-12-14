import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core"

import { user } from "./auth"

const time = (name: string) => timestamp(name, { withTimezone: true })

export const oauthClient = pgTable(
  "oauth_client",
  {
    id: text("id").primaryKey(),

    name: text("name").notNull(),
    redirectUris: text("redirect_uris").array().notNull(),
    createdAt: time("created_at").notNull().defaultNow(),
  },
  (table) => [index("oauth_client_created_idx").on(table.createdAt)],
)

export const oauthCode = pgTable(
  "oauth_code",
  {
    hash: text("hash").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    redirectUri: text("redirect_uri").notNull(),

    codeChallenge: text("code_challenge").notNull(),
    scopes: text("scopes").array().notNull(),
    resource: text("resource"),
    expiresAt: time("expires_at").notNull(),
  },
  (table) => [index("oauth_code_expiry_idx").on(table.expiresAt)],
)

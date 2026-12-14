import { index, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core"

import { user } from "./auth"

const time = (name: string) => timestamp(name, { withTimezone: true })

export const integrationConnection = pgTable(
  "integration_connection",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),

    provider: text("provider").notNull(),

    accountId: text("account_id").notNull(),
    accountName: text("account_name").notNull(),
    scope: text("scope").notNull().default(""),

    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),

    accessTokenExpiresAt: time("access_token_expires_at"),
    createdAt: time("created_at").notNull().defaultNow(),
    updatedAt: time("updated_at").notNull().defaultNow(),
  },

  (table) => [
    uniqueIndex("integration_connection_user_provider_unique").on(table.userId, table.provider),

    index("integration_connection_provider_account_idx").on(table.provider, table.accountId),
  ],
)

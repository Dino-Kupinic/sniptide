import "server-only"

import { integrationConnection } from "@workspace/db/schema"
import { and, desc, eq } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { seal, unseal } from "@/lib/sealed"

import { refreshTokens, type Tokens } from "./oauth"
import { getProvider, providers } from "./providers"

const PURPOSE = "integration-tokens:v1"

const EXPIRY_MARGIN = 60_000

const context = (userId: string, provider: string, kind: "access" | "refresh") =>
  `${userId}:${provider}:${kind}`

function sealTokens(userId: string, provider: string, tokens: Tokens) {
  return {
    scope: tokens.scope,
    accessToken: seal(tokens.accessToken, context(userId, provider, "access"), PURPOSE),
    refreshToken: tokens.refreshToken
      ? seal(tokens.refreshToken, context(userId, provider, "refresh"), PURPOSE)
      : null,
    accessTokenExpiresAt: tokens.expiresAt,
    updatedAt: new Date(),
  }
}

const mine = (userId: string, provider: string) =>
  and(eq(integrationConnection.userId, userId), eq(integrationConnection.provider, provider))

export async function saveConnection(
  userId: string,
  provider: string,
  account: { id: string; name: string },
  tokens: Tokens,
) {
  const values = {
    accountId: account.id,
    accountName: account.name,
    ...sealTokens(userId, provider, tokens),
  }
  await getDb()
    .insert(integrationConnection)
    .values({ userId, provider, ...values })
    .onConflictDoUpdate({
      target: [integrationConnection.userId, integrationConnection.provider],
      set: { ...values, createdAt: new Date() },
    })
}

export async function removeConnection(userId: string, provider: string) {
  const [row] = await getDb()
    .delete(integrationConnection)
    .where(mine(userId, provider))
    .returning({ accessToken: integrationConnection.accessToken })
  if (!row) return null
  try {
    return unseal(row.accessToken, context(userId, provider, "access"), PURPOSE)
  } catch {
    return null
  }
}

export async function accessToken(userId: string, providerId: string): Promise<string | null> {
  const [row] = await getDb().select().from(integrationConnection).where(mine(userId, providerId))
  if (!row) return null
  const provider = getProvider(providerId)
  try {
    if (!provider) throw new Error("Unknown provider.")
    const expires = row.accessTokenExpiresAt?.getTime()
    if (expires === undefined || expires - EXPIRY_MARGIN > Date.now())
      return unseal(row.accessToken, context(userId, providerId, "access"), PURPOSE)

    const credentials = provider.oauth.credentials()
    if (!row.refreshToken || !credentials) throw new Error("The token expired.")
    const stored = unseal(row.refreshToken, context(userId, providerId, "refresh"), PURPOSE)
    const tokens = await refreshTokens(provider, credentials, stored)
    if (!tokens) throw new Error("The provider refused to renew the token.")
    await getDb()
      .update(integrationConnection)
      .set(
        sealTokens(userId, providerId, {
          ...tokens,

          refreshToken: tokens.refreshToken ?? stored,
        }),
      )
      .where(eq(integrationConnection.id, row.id))
    return tokens.accessToken
  } catch {
    await getDb().delete(integrationConnection).where(eq(integrationConnection.id, row.id))
    return null
  }
}

export async function accountToken(providerId: string, accountId: string) {
  const [row] = await getDb()
    .select({ userId: integrationConnection.userId })
    .from(integrationConnection)
    .where(
      and(
        eq(integrationConnection.provider, providerId),
        eq(integrationConnection.accountId, accountId),
      ),
    )
    .orderBy(desc(integrationConnection.updatedAt))
    .limit(1)
  return row ? accessToken(row.userId, providerId) : null
}

export interface IntegrationSummary {
  id: string
  name: string

  available: boolean
  connection: { account: string; connectedAt: number } | null
}

export async function listIntegrations(userId: string): Promise<IntegrationSummary[]> {
  const rows = await getDb()
    .select({
      provider: integrationConnection.provider,
      account: integrationConnection.accountName,
      connectedAt: integrationConnection.createdAt,
    })
    .from(integrationConnection)
    .where(eq(integrationConnection.userId, userId))
  return providers.map((provider) => {
    const row = rows.find((candidate) => candidate.provider === provider.id)
    return {
      id: provider.id,
      name: provider.name,
      available: provider.oauth.credentials() !== null,
      connection: row ? { account: row.account, connectedAt: row.connectedAt.getTime() } : null,
    }
  })
}

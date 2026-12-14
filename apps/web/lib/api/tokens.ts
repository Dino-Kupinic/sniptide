import "server-only"

import { createHash, randomBytes } from "node:crypto"

import { apiToken, oauthClient, user } from "@workspace/db/schema"
import { and, asc, eq, sql } from "drizzle-orm"
import { z } from "zod"

import { getDb } from "@/lib/db"
import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"
import { announceAuthRevoke } from "@/lib/live/changes"
import { agentClientFromName } from "@/lib/onboarding"
import type { Hit, Limit } from "@/lib/rate-limit"
import { DAY, HOUR_SECONDS } from "@/lib/time"

import { meterRequest, meterTokenUse } from "./meter"
import { type Scope, SCOPES } from "./scopes"
import {
  clearTokenAuthCache,
  invalidateTokenAuthCache,
  tokenAuthCache,
  type TokenOwner,
} from "./token-cache"

export { clearTokenAuthCache, invalidateTokenAuthCache, type TokenOwner }

export const TOKEN_PREFIX = "snpt_"
export const MAX_TOKENS = 25
const TOKEN_EXPIRIES = ["30d", "90d", "1y", "never"] as const
export type TokenExpiry = (typeof TOKEN_EXPIRIES)[number]
const EXPIRY_DAYS: Record<Exclude<TokenExpiry, "never">, number> = {
  "30d": 30,
  "90d": 90,
  "1y": 365,
}

const LAST_USED_GRANULARITY_MS = 60_000
const TOKEN_AUTH_TTL_MS = 5_000
const TOKEN_AUTH_MAX_ENTRIES = 4_096
const BEARER_RE = /^Bearer ([A-Za-z0-9_-]{16,128})$/

export interface TokenSummary {
  id: string
  name: string
  prefix: string
  scopes: Scope[]
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null

  connectedApp: boolean
}

const tokenInputSchema = z.object({
  name: z.string().trim().min(1, "Name the token.").max(60, "Use at most 60 characters."),

  write: z.boolean(),
  expiry: z.enum(TOKEN_EXPIRIES),
})
export type TokenInput = z.input<typeof tokenInputSchema>

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

function scopesOf(value: string[]): Scope[] {
  return SCOPES.filter((scope) => value.includes(scope))
}

function summary(row: typeof apiToken.$inferSelect): TokenSummary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: scopesOf(row.scopes),
    createdAt: row.createdAt.getTime(),
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,

    expiresAt: (row.clientId ? row.refreshExpiresAt : row.expiresAt)?.getTime() ?? null,
    connectedApp: row.clientId !== null,
  }
}

export type CreateTokenResult =
  { ok: true; token: string; summary: TokenSummary } | { ok: false; error: string }

export async function createToken(owner: string, input: TokenInput): Promise<CreateTokenResult> {
  const parsed = tokenInputSchema.safeParse(input)
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the token." }
  const { name, write, expiry } = parsed.data
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`
  const now = Date.now()
  return getDb().transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, owner)).for("update")
    const [count] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(apiToken)
      .where(eq(apiToken.ownerId, owner))
    if ((count?.count ?? 0) >= MAX_TOKENS)
      return {
        ok: false as const,
        error: `You can have up to ${MAX_TOKENS} tokens. Revoke one you no longer use.`,
      }
    const [row] = await tx
      .insert(apiToken)
      .values({
        ownerId: owner,
        name,
        prefix: token.slice(0, TOKEN_PREFIX.length + 6),
        hash: hashToken(token),
        scopes: write ? ["read", "write"] : ["read"],
        createdAt: new Date(now),
        expiresAt: expiry === "never" ? null : new Date(now + EXPIRY_DAYS[expiry] * DAY),
      })
      .returning()
    if (!row) return { ok: false as const, error: "Couldn't create the token. Try again." }
    return { ok: true as const, token, summary: summary(row) }
  })
}

export async function listTokens(owner: string): Promise<TokenSummary[]> {
  const rows = await getDb()
    .select()
    .from(apiToken)
    .where(eq(apiToken.ownerId, owner))
    .orderBy(asc(apiToken.createdAt), asc(apiToken.id))
  return rows.map(summary)
}

export async function revokeToken(owner: string, id: string) {
  if (!z.uuid().safeParse(id).success) return false
  const rows = await getDb()
    .delete(apiToken)
    .where(and(eq(apiToken.ownerId, owner), eq(apiToken.id, id)))
    .returning({ id: apiToken.id })
  if (rows.length > 0) void announceAuthRevoke(`t:${id}:${owner}`)
  return rows.length > 0
}

export function tokenRequestLimit(tokenId: string): Limit {
  return {
    policy: "api-token",
    key: `${TOKEN_LIMIT_PREFIX}${tokenId}`,
    max: 3600,
    windowSeconds: HOUR_SECONDS,
  }
}
const TOKEN_LIMIT_PREFIX = "api:token:"

function readCachedTokenAuth(hash: string, now: number): TokenOwner | null {
  const cache = tokenAuthCache()
  const cached = cache.get(hash)
  if (!cached) return null
  if (
    cached.cachedUntil <= now ||
    (cached.tokenExpiresAt !== null && cached.tokenExpiresAt <= now)
  ) {
    cache.delete(hash)
    return null
  }
  if (now - cached.lastMarkedUsedAt >= LAST_USED_GRANULARITY_MS) {
    cached.lastMarkedUsedAt = now
    meterTokenUse(cached.owner.tokenId)
  }
  return cached.owner
}

function writeCachedTokenAuth(options: {
  hash: string
  owner: TokenOwner
  expiresAt: Date | null
  lastMarkedUsedAt: number
  now: number
}) {
  const cache = tokenAuthCache()
  if (cache.size >= TOKEN_AUTH_MAX_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  const tokenExpiresAt = options.expiresAt ? options.expiresAt.getTime() : null
  const cachedUntil =
    tokenExpiresAt !== null
      ? Math.min(options.now + TOKEN_AUTH_TTL_MS, tokenExpiresAt)
      : options.now + TOKEN_AUTH_TTL_MS
  cache.set(options.hash, {
    owner: options.owner,
    tokenExpiresAt,
    cachedUntil,
    lastMarkedUsedAt: options.lastMarkedUsedAt,
  })
}

async function lookupTokenRow(hash: string) {
  const [row] = await getDb()
    .select({
      id: apiToken.id,
      ownerId: apiToken.ownerId,
      scopes: apiToken.scopes,
      expiresAt: apiToken.expiresAt,
      lastUsedAt: apiToken.lastUsedAt,
      client: oauthClient.name,
      suspendedAt: user.suspendedAt,
    })
    .from(apiToken)
    .innerJoin(user, eq(apiToken.ownerId, user.id))
    .leftJoin(oauthClient, eq(apiToken.clientId, oauthClient.id))
    .where(eq(apiToken.hash, hash))
  return row ?? null
}

function extractBearerHash(header: string | null | undefined): string | null {
  if (!header) return null
  const match = BEARER_RE.exec(header.trim())
  return match?.[1]?.startsWith(TOKEN_PREFIX) ? hashToken(match[1]) : null
}

export function authenticateCachedSync(
  authHeader: string | undefined,
  options?: { now?: number; force?: boolean },
): TokenOwner | null {
  if (!isProductionCacheEnabled(options?.force)) return null
  const hash = extractBearerHash(authHeader)
  return hash ? readCachedTokenAuth(hash, options?.now ?? Date.now()) : null
}

function isTokenActive(
  row: { suspendedAt: Date | null; expiresAt: Date | null } | null,
  now: number,
): row is NonNullable<Awaited<ReturnType<typeof lookupTokenRow>>> {
  if (!row || row.suspendedAt) return false
  return !row.expiresAt || row.expiresAt.getTime() > now
}

export async function authenticate(
  request: Request,
  options?: { useCache?: boolean },
): Promise<TokenOwner | null> {
  const hash = extractBearerHash(request.headers.get("authorization"))
  if (!hash) return null
  const useCache = options?.useCache ?? isProductionCacheEnabled()
  const now = Date.now()
  const cached = useCache ? readCachedTokenAuth(hash, now) : null
  if (cached) return cached
  const row = await lookupTokenRow(hash)

  if (!isTokenActive(row, now)) return null
  const lastUsedMs = row.lastUsedAt?.getTime() ?? 0
  const staleLastUsed = lastUsedMs < now - LAST_USED_GRANULARITY_MS
  if (staleLastUsed) meterTokenUse(row.id)
  const owner: TokenOwner = {
    tokenId: row.id,
    userId: row.ownerId,
    scopes: scopesOf(row.scopes),
    agent: row.client === null ? null : agentClientFromName(row.client),
  }
  if (useCache) {
    writeCachedTokenAuth({
      hash,
      owner,
      expiresAt: row.expiresAt,
      lastMarkedUsedAt: staleLastUsed ? now : lastUsedMs,
      now,
    })
  }
  return owner
}

export async function admitToken(
  request: Request,
  now = new Date(),
): Promise<{ owner: TokenOwner; quota: Hit } | null> {
  const owner = await authenticate(request)
  return owner ? { owner, quota: await meterRequest(owner, now) } : null
}

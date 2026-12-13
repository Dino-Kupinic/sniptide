import "server-only"

import { createHash, randomBytes } from "node:crypto"
import { apiToken, oauthClient, user } from "@workspace/db/schema"
import { and, asc, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { getDb } from "@/lib/db"
import { type AgentClient, agentClientFromName } from "@/lib/onboarding"
import type { Hit, Limit } from "@/lib/rate-limit"
import { DAY, HOUR_SECONDS } from "@/lib/time"
import { meterRequest, meterTokenUse } from "./meter"
import { SCOPES, type Scope } from "./scopes"

// Personal API tokens (packages/db/src/schema/tokens.ts). A token acts for the account that made
// it, limited to its scopes: `read` lists and pulls pastes and env groups, `write` creates them.
// Only a hash is stored, so a lost token can't be shown again; it's revoked and replaced.

export const TOKEN_PREFIX = "snpt_"
export const MAX_TOKENS = 25
const TOKEN_EXPIRIES = ["30d", "90d", "1y", "never"] as const
export type TokenExpiry = (typeof TOKEN_EXPIRIES)[number]
const EXPIRY_DAYS: Record<Exclude<TokenExpiry, "never">, number> = {
  "30d": 30,
  "90d": 90,
  "1y": 365,
}
// last_used_at is a hint for the settings list, so it's written at most once a minute per token.
const LAST_USED_GRANULARITY_MS = 60_000
const TOKEN_AUTH_TTL_MS = 5_000
const TOKEN_AUTH_MAX_ENTRIES = 4_096
const BEARER_RE = /^Bearer ([A-Za-z0-9_-]{16,128})$/

interface CachedTokenAuth {
  owner: TokenOwner
  tokenExpiresAt: number | null
  cachedUntil: number
  lastMarkedUsedAt: number
}

const tokenAuthGlobals = globalThis as typeof globalThis & {
  __sniptideTokenAuthCache?: Map<string, CachedTokenAuth>
}

function tokenAuthCache() {
  tokenAuthGlobals.__sniptideTokenAuthCache ??= new Map()
  return tokenAuthGlobals.__sniptideTokenAuthCache
}

export function invalidateTokenAuthCache(target: {
  tokenId?: string
  ownerId?: string
  hash?: string
}) {
  const cache = tokenAuthCache()
  if (target.hash) cache.delete(target.hash)
  if (!target.tokenId && !target.ownerId) return
  for (const [hash, entry] of cache) {
    if (
      (target.tokenId && entry.owner.tokenId === target.tokenId) ||
      (target.ownerId && entry.owner.userId === target.ownerId)
    ) {
      cache.delete(hash)
    }
  }
}

export function clearTokenAuthCache() {
  tokenAuthCache().clear()
}

export interface TokenSummary {
  id: string
  name: string
  prefix: string
  scopes: Scope[]
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number | null
  // Held by an app the owner connected through OAuth (lib/oauth) rather than made in Settings.
  connectedApp: boolean
}

export interface TokenOwner {
  tokenId: string
  userId: string
  scopes: Scope[]
  // The agent client behind an OAuth connection, or null for a personal token.
  agent?: AgentClient | null
}

const tokenInputSchema = z.object({
  name: z.string().trim().min(1, "Name the token.").max(60, "Use at most 60 characters."),
  // Writing without reading back what you wrote isn't useful, so write always comes with read.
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
    // A connected app renews its hourly access token, so the grant ends with its refresh token.
    expiresAt: (row.clientId ? row.refreshExpiresAt : row.expiresAt)?.getTime() ?? null,
    connectedApp: row.clientId !== null,
  }
}

export type CreateTokenResult =
  | { ok: true; token: string; summary: TokenSummary }
  | { ok: false; error: string }

// Makes a token for `owner` and returns it in full, the only time it's ever available.
export async function createToken(owner: string, input: TokenInput): Promise<CreateTokenResult> {
  const parsed = tokenInputSchema.safeParse(input)
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the token." }
  const { name, write, expiry } = parsed.data
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`
  const now = Date.now()
  return getDb().transaction(async (tx) => {
    // Serializes token creation per account, so two at once can't both pass the limit.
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

// The account's tokens, oldest first. Never includes the tokens themselves.
export async function listTokens(owner: string): Promise<TokenSummary[]> {
  const rows = await getDb()
    .select()
    .from(apiToken)
    .where(eq(apiToken.ownerId, owner))
    .orderBy(asc(apiToken.createdAt), asc(apiToken.id))
  return rows.map(summary)
}

// Deleting the row is the revocation: the next request with that token gets a 401.
export async function revokeToken(owner: string, id: string) {
  if (!z.uuid().safeParse(id).success) return false
  const rows = await getDb()
    .delete(apiToken)
    .where(and(eq(apiToken.ownerId, owner), eq(apiToken.id, id)))
    .returning({ id: apiToken.id })
  if (rows.length > 0) invalidateTokenAuthCache({ tokenId: id })
  return rows.length > 0
}

// The limit every request with a valid token counts against, so a leaked token or a looping agent
// can't hammer the server.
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

// Synchronous auth lookup for the production HTTP fast-path (cache hits only).
export function authenticateCachedSync(
  authHeader: string | undefined,
  options?: { now?: number; force?: boolean },
): TokenOwner | null {
  if (!options?.force && process.env.NODE_ENV === "test") return null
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

// The account and scopes behind a request's `Authorization: Bearer <token>`, or null for a
// missing, malformed, unknown, revoked or expired token, or one whose account is suspended. A token whose last-used time is stale
// is marked for the next meter flush, so looking a token up writes nothing.
export async function authenticate(
  request: Request,
  options?: { useCache?: boolean },
): Promise<TokenOwner | null> {
  const hash = extractBearerHash(request.headers.get("authorization"))
  if (!hash) return null
  const useCache = options?.useCache ?? process.env.NODE_ENV !== "test"
  const now = Date.now()
  const cached = useCache ? readCachedTokenAuth(hash, now) : null
  if (cached) return cached
  const row = await lookupTokenRow(hash)
  // A suspended account's tokens answer like revoked ones until it is reinstated.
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

// `authenticate` for a request that is about to be served: it also counts the request in the
// account's usage and against the token's rate limit, and returns that verdict.
export async function admitToken(
  request: Request,
  now = new Date(),
): Promise<{ owner: TokenOwner; quota: Hit } | null> {
  const owner = await authenticate(request)
  return owner ? { owner, quota: await meterRequest(owner, now) } : null
}

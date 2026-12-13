import "server-only"

import type { AgentClient } from "@/lib/onboarding"

import type { Scope } from "./scopes"

export interface TokenOwner {
  tokenId: string
  userId: string
  scopes: Scope[]
  // The agent client behind an OAuth connection, or null for a personal token.
  agent?: AgentClient | null
}

export interface CachedTokenAuth {
  owner: TokenOwner
  tokenExpiresAt: number | null
  cachedUntil: number
  lastMarkedUsedAt: number
}

const tokenAuthGlobals = globalThis as typeof globalThis & {
  __sniptideTokenAuthCache?: Map<string, CachedTokenAuth>
}

export function tokenAuthCache() {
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

import "server-only"

import { revalidatePath } from "next/cache"

import { invalidateOwnerApiCache } from "@/lib/api/read-cache"
import { invalidateTokenAuthCache } from "@/lib/api/token-cache"
import { getDb } from "@/lib/db"
import { runBestEffortWork } from "@/lib/request-admission"

const CHANNEL = "sniptide_changes"
const AUTH_REVOKE_CHANNEL = "sniptide_auth_revoke"

type Listener = () => void

const globalLive = globalThis as typeof globalThis & {
  __sniptideLive?: {
    listeners: Map<string, Set<Listener>>
    listening?: Promise<unknown>
    authListening?: Promise<unknown>
  }
}

function registry() {
  globalLive.__sniptideLive ??= { listeners: new Map() }
  return globalLive.__sniptideLive
}

function applyAuthRevocationPayload(payload: string) {
  if (payload.startsWith("u:")) {
    const userId = payload.slice(2)
    if (!userId) return
    invalidateTokenAuthCache({ ownerId: userId })
    invalidateOwnerApiCache(userId)
    return
  }
  if (payload.startsWith("t:")) {
    const rest = payload.slice(2)
    const sep = rest.indexOf(":")
    const tokenId = sep === -1 ? rest : rest.slice(0, sep)
    const ownerId = sep === -1 ? "" : rest.slice(sep + 1)
    if (tokenId) invalidateTokenAuthCache({ tokenId })
    if (ownerId) invalidateOwnerApiCache(ownerId)
  }
}

export async function announceAuthRevoke(payload: string) {
  applyAuthRevocationPayload(payload)
  return runBestEffortWork(async () => {
    try {
      await getDb().$client.notify(AUTH_REVOKE_CHANNEL, payload)
    } catch (error) {
      console.warn("[live] could not announce auth revocation", error)
    }
  })
}

export async function startAuthRevocationListener() {
  const live = registry()
  live.authListening ??= getDb()
    .$client.listen(AUTH_REVOKE_CHANNEL, (payload) => {
      applyAuthRevocationPayload(payload)
    })
    .catch((error) => {
      live.authListening = undefined
      throw error
    })
  await live.authListening
}

export async function announceChange(userId: string) {
  invalidateOwnerApiCache(userId)
  return runBestEffortWork(async () => {
    try {
      await getDb().$client.notify(CHANNEL, userId)
    } catch (error) {
      console.warn("[live] could not announce a change", error)
    }
  })
}

export async function revalidateWorkspace(...userIds: string[]) {
  revalidatePath("/", "layout")
  await Promise.all([...new Set(userIds)].map(announceChange))
}

export async function subscribeToChanges(userId: string, listener: Listener) {
  const live = registry()
  live.listening ??= getDb()
    .$client.listen(CHANNEL, (payload) => {
      for (const notify of live.listeners.get(payload) ?? []) notify()
    })
    .catch((error) => {
      live.listening = undefined
      throw error
    })
  await live.listening

  const listeners = live.listeners.get(userId) ?? new Set()
  listeners.add(listener)
  live.listeners.set(userId, listeners)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) live.listeners.delete(userId)
  }
}

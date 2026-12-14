import {
  KEY_ID_PATTERN,
  KEY_PATTERN,
  keyIdOf,
  withKeyFragment,
} from "@sniptide/contracts/encryption"
import * as React from "react"

const STORAGE_KEY = "sniptide.e2e.keys"
const CHANGED = "sniptide:e2e-keys"

function readAll(): Record<string, string> {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}")
    if (typeof stored !== "object" || stored === null) return {}
    return Object.fromEntries(
      Object.entries(stored).filter(
        (entry): entry is [string, string] =>
          KEY_ID_PATTERN.test(entry[0]) &&
          typeof entry[1] === "string" &&
          KEY_PATTERN.test(entry[1]),
      ),
    )
  } catch {
    return {}
  }
}

export function findKey(keyId: string): string | null {
  if (typeof window === "undefined") return null
  return readAll()[keyId] ?? null
}

export async function rememberKey(key: string) {
  try {
    const keys = { ...readAll(), [await keyIdOf(key)]: key }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(keys))
    window.dispatchEvent(new Event(CHANGED))
    return true
  } catch {
    return false
  }
}

export function subscribeKeys(onChange: () => void) {
  window.addEventListener(CHANGED, onChange)
  window.addEventListener("storage", onChange)
  return () => {
    window.removeEventListener(CHANGED, onChange)
    window.removeEventListener("storage", onChange)
  }
}

export function keyedUrl(url: string, keyId: string | null | undefined) {
  const key = keyId ? findKey(keyId) : null
  return key ? withKeyFragment(url, key) : url
}

export function useKeyedUrl(url: string, keyId: string | null | undefined) {
  return React.useSyncExternalStore(
    subscribeKeys,
    () => keyedUrl(url, keyId),
    () => url,
  )
}

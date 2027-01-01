import { timingSafeEqual } from "node:crypto"

import { routeSegment } from "./links"

export function unlockCookieName(slug: string) {
  return `sniptide_unlock_${routeSegment(slug)}`
}

export async function unlockToken(slug: string, passwordHash: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${slug}:${passwordHash}`),
  )
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function verifyUnlockToken(cookie: string | undefined, expected: string): boolean {
  if (!cookie) return false
  const actual = Buffer.from(cookie, "utf8")
  const target = Buffer.from(expected, "utf8")
  return actual.length === target.length && timingSafeEqual(actual, target)
}

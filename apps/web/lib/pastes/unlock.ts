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

import { isValidUsername } from "@workspace/auth/username"

import { DAY } from "@/lib/time"

import type { Expiry } from "./types"

const EXPIRY_MS: Record<Exclude<Expiry, "never">, number> = {
  "1h": 3_600_000,
  "1d": DAY,
  "1w": 7 * DAY,
  "1m": 30 * DAY,
  "1y": 365 * DAY,
}

const LINK_NAME_PATTERN = /^[A-Za-z0-9_-]{1,40}$/

export function customLink(handle: string, name: string) {
  return `@${handle}/${name}`
}

export function customLinkName(slug: string, handle: string | null | undefined) {
  if (!handle || !slug.startsWith(`@${handle}/`)) return ""
  return slug.slice(handle.length + 2)
}

export function isCustomLink(slug: string, handle: string | null | undefined) {
  if (!handle || !isValidUsername(handle)) return false
  return LINK_NAME_PATTERN.test(customLinkName(slug, handle))
}

export const ROUTE_SEPARATOR = "~"

export function slugFromRoute(segment: string) {
  return segment.includes(ROUTE_SEPARATOR) ? `@${segment.replace(ROUTE_SEPARATOR, "/")}` : segment
}

export function routeSegment(slug: string) {
  return slug.startsWith("@") ? slug.slice(1).replace("/", ROUTE_SEPARATOR) : slug
}

export function expiresAtFor(expiry: Expiry, from = Date.now()) {
  return expiry === "never" ? null : from + EXPIRY_MS[expiry]
}

export function resolveExpiry(expiry: Expiry | "keep", current: Date | null, from: number) {
  if (expiry === "keep") return current
  if (expiry === "never") return null
  return new Date(from + EXPIRY_MS[expiry])
}

export function randomSlug() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
  const length = 8
  const bytes = new Uint8Array(length * 2)

  const ceiling = 256 - (256 % alphabet.length)
  let slug = ""
  while (slug.length < length) {
    crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      if (byte >= ceiling) continue
      slug += alphabet[byte % alphabet.length]
      if (slug.length === length) break
    }
  }
  return slug
}

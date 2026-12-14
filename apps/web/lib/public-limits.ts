import "server-only"

import { clientAddress } from "@/lib/client-ip"
import { hit, hitMetered, hitMeteredSync } from "@/lib/rate-limit"
import { seconds } from "@/lib/time"

const LIMITS = {
  raw: 120,
  markdown: 120,
  copy: 30,
  view: 30,
  preview: 60,
  reveal: 30,
} as const

export type PublicRoute = keyof typeof LIMITS

export async function retryAfterSecondsFromHeaders(headers: Headers, route: PublicRoute) {
  const address = clientAddress(headers)
  if (address === "unknown") return null

  const limit = {
    key: `public:${route}:${address}`,
    max: LIMITS[route],
    windowSeconds: seconds(60),
  }

  const attempt = route === "reveal" ? await hit([limit]) : await hitMetered(limit)
  return attempt.allowed ? null : attempt.retryAfterSeconds
}

export function retryAfterSecondsMeteredSync(
  headers: Headers,
  route: Exclude<PublicRoute, "reveal">,
): number | null {
  const address = clientAddress(headers)
  if (address === "unknown") return null
  const attempt = hitMeteredSync({
    key: `public:${route}:${address}`,
    max: LIMITS[route],
    windowSeconds: seconds(60),
  })
  return attempt.allowed ? null : attempt.retryAfterSeconds
}

export async function retryAfterSeconds(request: Request, route: PublicRoute) {
  return retryAfterSecondsFromHeaders(request.headers, route)
}

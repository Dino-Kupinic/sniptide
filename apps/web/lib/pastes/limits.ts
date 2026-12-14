import "server-only"

import { hit, type Limit } from "@/lib/rate-limit"
import { HOUR_SECONDS } from "@/lib/time"

export const limits = {
  create: (user: string): Limit => ({
    policy: "paste-create",
    key: `paste:create:${user}`,
    max: 30,
    windowSeconds: HOUR_SECONDS,
  }),
  edit: (user: string): Limit => ({
    key: `paste:edit:${user}`,
    max: 240,
    windowSeconds: HOUR_SECONDS,
  }),

  autosave: (user: string): Limit => ({
    key: `paste:autosave:${user}`,
    max: 1800,
    windowSeconds: HOUR_SECONDS,
  }),
  gist: (user: string): Limit => ({
    key: `paste:gist:${user}`,
    max: 20,
    windowSeconds: HOUR_SECONDS,
  }),
  webhook: (user: string): Limit => ({
    key: `paste:webhook:${user}`,
    max: 20,
    windowSeconds: HOUR_SECONDS,
  }),

  personLookup: (user: string): Limit => ({
    key: `paste:person-lookup:${user}`,
    max: 60,
    windowSeconds: HOUR_SECONDS,
  }),
  slugCheck: (user: string): Limit => ({
    key: `paste:slug-check:${user}`,
    max: 600,
    windowSeconds: HOUR_SECONDS,
  }),
}

export async function limited(...checks: Limit[]) {
  const result = await hit(checks)
  if (result.allowed) return null
  const minutes = Math.ceil(result.retryAfterSeconds / 60)
  return `You're doing that too often. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`
}

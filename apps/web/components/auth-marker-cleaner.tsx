"use client"

import { useEffect } from "react"

const AUTH_EVENTS = new Set(["signed_up", "signed_in"])
const AUTH_METHODS = new Set(["github", "google"])

// Lightweight URL auth-marker cleaner mounted when PostHog analytics is disabled, keeping
// `lib/analytics.ts` and the `posthog-js` dynamic loader out of initial page bundles.
export function AuthMarkerCleaner() {
  useEffect(() => {
    if (!window.location.search.includes("auth=")) return
    try {
      const url = new URL(window.location.href)
      const event = url.searchParams.get("auth")
      const method = url.searchParams.get("method")
      if (!event || !method || !AUTH_EVENTS.has(event) || !AUTH_METHODS.has(method)) return
      url.searchParams.delete("auth")
      url.searchParams.delete("method")
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      )
    } catch {
      // Ignore malformed URLs.
    }
  }, [])

  return null
}

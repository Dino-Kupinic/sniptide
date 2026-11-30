"use client"

import * as React from "react"
import {
  ANALYTICS_PATH,
  type AnalyticsConfig,
  consumeAuthMarker,
  startAnalytics,
} from "@/lib/analytics"
import { isAnalyticsExcluded } from "@/lib/analytics-preference"

// Starts PostHog when the server has a key. The key is read at runtime from the server rather
// than baked into the build, so one image serves sniptide.com and self-hosted instances alike.
export function Analytics() {
  React.useEffect(() => {
    if (isAnalyticsExcluded()) {
      consumeAuthMarker()
      return
    }
    // The SDK is a few hundred kilobytes, so it loads once the page is idle and never competes
    // with hydration. Like before it starts, events tracked until then are not sent.
    const start = () =>
      fetch(ANALYTICS_PATH)
        .then((response) =>
          response.status === 200 ? (response.json() as Promise<AnalyticsConfig>) : null,
        )
        .then(async (config) => {
          if (config) await startAnalytics(config)
          // Also without a key, so the marker never lingers in the address bar.
          consumeAuthMarker()
        })
        .catch(() => consumeAuthMarker())
    if (typeof window.requestIdleCallback !== "function") {
      const timer = setTimeout(start, 1000)
      return () => clearTimeout(timer)
    }
    const handle = window.requestIdleCallback(start, { timeout: 2000 })
    return () => window.cancelIdleCallback(handle)
  }, [])

  return null
}

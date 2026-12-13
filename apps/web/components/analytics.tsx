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
export function Analytics({ enabled = true }: { enabled?: boolean } = {}) {
  React.useEffect(() => {
    if (!enabled || isAnalyticsExcluded()) {
      consumeAuthMarker()
      return
    }
    // The SDK is a few hundred kilobytes, so wait until the page has finished loading and is idle
    // before fetching it. Like before it starts, events tracked until then are not sent.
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
    let idleHandle: number | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      if (typeof window.requestIdleCallback !== "function") {
        timer = setTimeout(start, 1000)
        return
      }
      idleHandle = window.requestIdleCallback(start, { timeout: 2000 })
    }
    const waitingForLoad =
      typeof document !== "undefined" &&
      typeof document.readyState === "string" &&
      document.readyState !== "complete" &&
      typeof window.addEventListener === "function"
    if (waitingForLoad) {
      window.addEventListener("load", schedule, { once: true })
    } else {
      schedule()
    }
    return () => {
      if (waitingForLoad) window.removeEventListener?.("load", schedule)
      if (timer !== undefined) clearTimeout(timer)
      if (idleHandle !== undefined) window.cancelIdleCallback?.(idleHandle)
    }
  }, [enabled])

  return null
}

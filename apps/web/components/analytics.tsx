"use client"

import * as React from "react"

import {
  ANALYTICS_PATH,
  type AnalyticsConfig,
  consumeAuthMarker,
  startAnalytics,
} from "@/lib/analytics"
import { isAnalyticsExcluded } from "@/lib/analytics-preference"

export function Analytics({ enabled = true }: { enabled?: boolean } = {}) {
  React.useEffect(() => {
    if (!enabled || isAnalyticsExcluded()) {
      consumeAuthMarker()
      return
    }

    const start = () =>
      fetch(ANALYTICS_PATH)
        .then((response) =>
          response.status === 200 ? (response.json() as Promise<AnalyticsConfig>) : null,
        )
        .then(async (config) => {
          if (config) await startAnalytics(config)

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

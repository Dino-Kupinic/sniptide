"use client"

import * as React from "react"

// Counts a visit to a share page that a CDN may have served from its cache, where the server never
// saw the request (lib/edge-cache.ts). The page renders this instead of counting on the server, so
// a visit counts once either way. The original referrer goes in the body, since the beacon's own
// Referer is the share page.
export function ViewBeacon() {
  React.useEffect(() => {
    const path = window.location.pathname.replace(/\/$/, "")
    const body = new Blob([JSON.stringify({ referrer: document.referrer })], {
      type: "text/plain",
    })
    navigator.sendBeacon?.(`${path}/view`, body)
  }, [])
  return null
}

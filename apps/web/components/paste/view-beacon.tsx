"use client"

import * as React from "react"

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

"use client"

import { useRouter } from "next/navigation"
import * as React from "react"

const SETTLE_MS = 400

export function LiveUpdates() {
  const router = useRouter()

  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending = false
    let dropped = false

    function refresh() {
      pending = false
      router.refresh()
    }

    function schedule() {
      pending = true
      if (document.hidden) return
      clearTimeout(timer)
      timer = setTimeout(refresh, SETTLE_MS)
    }

    const source = new EventSource("/api/live")
    source.addEventListener("change", schedule)
    source.addEventListener("error", () => {
      dropped = true
    })

    source.addEventListener("open", () => {
      if (!dropped) return
      dropped = false
      schedule()
    })

    function onVisibilityChange() {
      if (!document.hidden && pending) schedule()
    }
    document.addEventListener("visibilitychange", onVisibilityChange)

    return () => {
      clearTimeout(timer)
      source.close()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [router])

  return null
}

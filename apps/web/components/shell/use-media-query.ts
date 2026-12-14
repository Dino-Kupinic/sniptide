"use client"

import * as React from "react"

function useMediaQuery(query: string, serverValue: boolean) {
  return React.useSyncExternalStore(
    (notify) => {
      const list = window.matchMedia(query)
      list.addEventListener("change", notify)
      return () => list.removeEventListener("change", notify)
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  )
}

export const useIsDesktop = () => useMediaQuery("(min-width: 1024px)", true)

export const useCanHover = () => useMediaQuery("(hover: hover)", true)

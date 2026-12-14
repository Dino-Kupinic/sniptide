"use client"

import { createContext, useContext } from "react"

const SiteHostContext = createContext({ host: "sniptide.com", origin: "" })

export function SiteHostProvider({
  host,
  origin = "",
  children,
}: {
  host: string
  origin?: string
  children: React.ReactNode
}) {
  return <SiteHostContext value={{ host, origin }}>{children}</SiteHostContext>
}

export function useSiteHost() {
  return useContext(SiteHostContext).host
}

export function useSiteOrigin() {
  return useContext(SiteHostContext).origin
}

"use client"

import { createContext, type ReactNode, use } from "react"

const AppUrlContext = createContext("https://app.sniptide.com")

export function AppUrlProvider({ value, children }: { value: string; children: ReactNode }) {
  return <AppUrlContext value={value}>{children}</AppUrlContext>
}

export function useAppUrl() {
  return use(AppUrlContext)
}

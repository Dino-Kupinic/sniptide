"use client"

import { SkulletProvider } from "skullet/react"

export function LoadingProvider({ children }: { children: React.ReactNode }) {
  return (
    <SkulletProvider
      reveal={{ duration: 0, hold: 300 }}
      theme={{
        light: { base: "var(--muted)", highlight: "var(--border)" },
        dark: { base: "var(--muted)", highlight: "var(--border)" },
        radius: "4px",
        animation: "none",
        speed: "slow",
      }}
    >
      {children}
    </SkulletProvider>
  )
}

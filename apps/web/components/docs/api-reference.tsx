"use client"

import "@scalar/api-reference-react/style.css"
import { useTheme } from "next-themes"
import dynamic from "next/dynamic"
import { useEffect, useState } from "react"

const ApiReferenceReact = dynamic(
  () => import("@scalar/api-reference-react").then((module) => module.ApiReferenceReact),
  { ssr: false },
)

const customCss = `
.scalar-app, .light-mode, .dark-mode {
  --scalar-font: var(--font-sans), ui-sans-serif, system-ui, sans-serif;
  --scalar-font-code: var(--font-mono), ui-monospace, monospace;
  --scalar-radius: 0px;
  --scalar-radius-lg: 0px;
  --scalar-radius-xl: 0px;
}
.light-mode {
  --scalar-background-1: #ffffff;
  --scalar-background-2: #f4f4f4;
  --scalar-background-3: #e8e8e8;
  --scalar-background-accent: #2a26ec14;
  --scalar-color-1: #1b1919;
  --scalar-color-2: #6b6b6b;
  --scalar-color-3: #8a8a8a;
  --scalar-color-accent: #2a26ec;
  --scalar-border-color: #e8e8e8;
  --scalar-button-1: #1b1919;
  --scalar-button-1-color: #ffffff;
  --scalar-button-1-hover: #3a3737;
}
.dark-mode {
  --scalar-background-1: #121111;
  --scalar-background-2: #1a1919;
  --scalar-background-3: #242222;
  --scalar-background-accent: #2a26ec29;
  --scalar-color-1: #f4f4f4;
  --scalar-color-2: #a3a3a3;
  --scalar-color-3: #7a7a7a;
  --scalar-color-accent: #8f8cff;
  --scalar-border-color: #2f2c2c;
  --scalar-button-1: #f4f4f4;
  --scalar-button-1-color: #121111;
  --scalar-button-1-hover: #d4d4d4;
}
`

export function ApiReference() {
  const { resolvedTheme } = useTheme()

  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted) return null

  return (
    <ApiReferenceReact
      configuration={{
        url: "/api/openapi.json",

        servers: [{ url: window.location.origin, description: "This server" }],
        theme: "none",
        customCss,
        withDefaultFonts: false,
        forceDarkModeState: resolvedTheme === "dark" ? "dark" : "light",
        hideDarkModeToggle: true,
        telemetry: false,

        showDeveloperTools: "never",
        agent: { disabled: true },
        mcp: { disabled: true },
        defaultHttpClient: { targetKey: "shell", clientKey: "curl" },
      }}
    />
  )
}

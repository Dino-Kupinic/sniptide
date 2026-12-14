"use client"

import { ThemeProvider as NextThemesProvider } from "next-themes"
import { usePathname } from "next/navigation"

const printPath = /^\/(?!(?:pastes|collections|secrets|secret-share|dev)\/)[^/]+\/print$/

function ThemeProvider({ children, ...props }: React.ComponentProps<typeof NextThemesProvider>) {
  const pathname = usePathname()
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      forcedTheme={printPath.test(pathname) ? "light" : undefined}
      {...props}
    >
      {children}
    </NextThemesProvider>
  )
}

export { ThemeProvider }

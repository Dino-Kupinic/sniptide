"use client"

import { Logo } from "@sniptide/ui/components/logo"
import { TooltipProvider } from "@sniptide/ui/components/tooltip"
import { useTranslations } from "next-intl"

import { DesktopHeaderProvider, HeaderSlotsProvider, type PageTopBarProps } from "./page-header"

// The frame around the editor for a visitor without a session. The editor renders the desktop bar
// via PageTopBar so its action buttons are included in the server HTML. Phones show the editor's
// own top bar and bottom bar instead, as they do inside the app.
export function GuestShell({ children }: { children: React.ReactNode }) {
  const t = useTranslations("Workspace")
  return (
    <TooltipProvider delay={300}>
      <HeaderSlotsProvider>
        <DesktopHeaderProvider renderer={GuestTopBar}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:p-3 focus:text-foreground focus:ring-2 focus:ring-ring"
          >
            {t("skipToMain")}
          </a>
          <div className="flex min-h-svh flex-col bg-background has-data-grouped:max-lg:bg-grouped">
            <main id="main-content" tabIndex={-1} className="flex flex-1 flex-col">
              {children}
            </main>
          </div>
        </DesktopHeaderProvider>
      </HeaderSlotsProvider>
    </TooltipProvider>
  )
}

function GuestTopBar({ actions }: PageTopBarProps) {
  return (
    <header className="sticky top-0 z-30 hidden h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-sidebar px-10 lg:flex">
      <a
        href="/"
        className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Logo />
      </a>
      <div
        data-header-actions=""
        className="flex shrink-0 flex-wrap items-center gap-2 empty:hidden"
      >
        {actions}
      </div>
    </header>
  )
}

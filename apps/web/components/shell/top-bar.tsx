"use client"

import { Button } from "@sniptide/ui/components/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@sniptide/ui/components/tooltip"
import { cn } from "@sniptide/ui/lib/utils"
import {
  ChevronRightIcon,
  MoreHorizontalIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import Link from "next/link"
import { usePathname } from "next/navigation"
import * as React from "react"

import { NewCollectionButton } from "@/components/collections/new-collection"
import { useCommandMenu } from "@/components/command-menu/command-menu"
import { ImportGistButton } from "@/components/lists/import-gist"
import { ViewToggle } from "@/components/lists/toolbar"
import { ShortcutKeys, useShortcutLabel } from "@/components/shortcuts/shortcut-keys"
import { formatNumber } from "@/lib/format"

import { type Crumb, useBackCrumb } from "./back-crumb"
import { fallbackCrumb, normalizeAppPath, pageTitle } from "./nav-config"
import { NotificationsMenu } from "./notifications-menu"
import { useHeaderSlotRefs, useListView } from "./page-header"
import { useSettledShellData, useShellData } from "./shell-data"

const iconButtonClass =
  "rounded-lg inline-flex size-9 shrink-0 items-center justify-center text-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 [&_svg]:size-4"

// Desktop top bar (lg and up): the page title on the left, the page's own actions on the right,
// with notifications at the far right, separated from page actions. The sidebar
// toggle lives next to the logo, and moves in here only while the sidebar is hidden.
// Below lg the shell shows MobileTopBar instead.
export function TopBar({
  onToggleSidebar,
  sidebarOpen,
  title,
  actions,
  parent,
}: {
  onToggleSidebar: () => void
  sidebarOpen: boolean
  // When provided, the page renders its title and actions directly during SSR instead of
  // portaling them after hydration.
  title?: React.ReactNode
  actions?: React.ReactNode
  // Where the breadcrumb leads when there is no earlier page in the app to go back to.
  parent?: Crumb
}) {
  const t = useTranslations("Workspace")
  const secretsT = useTranslations("Secrets")
  const collections = useSettledShellData()?.collections.length ?? 0
  const pathname = normalizeAppPath(usePathname())
  const { setTitle, setActions } = useHeaderSlotRefs()
  const fallback = fallbackCrumb(pathname)
  const crumb = useBackCrumb(parent ?? { href: fallback.href, label: t(fallback.label) })
  const { view, setView } = useListView()
  const pasteList = pathname === "/pastes" || pathname === "/starred"
  const collection = /^\/collections\/[^/]+$/.test(pathname)
  const shared = pathname === "/shared"

  return (
    <header className="group/header sticky top-0 z-30 hidden min-h-14 shrink-0 flex-wrap items-center gap-3 border-b border-border bg-background px-6 py-2 lg:flex">
      {sidebarOpen ? null : (
        <>
          <SidebarToggle onToggle={onToggleSidebar} open={false} className="-ml-2" />
          <span aria-hidden="true" className="h-5 w-px bg-border" />
        </>
      )}

      {/* The crumb before the title leads back to the page the person came from, such as the
          collection a paste was opened from. Without one it leads to the page's parent. */}
      <nav
        aria-label={t("breadcrumb")}
        className="flex min-w-0 shrink items-center gap-1.5 text-sm"
      >
        <Link
          href={crumb.href}
          className="max-w-60 truncate rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          {crumb.label}
        </Link>
        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </nav>
      <div
        ref={title === undefined ? setTitle : undefined}
        aria-current="page"
        className={cn("group/title -ml-1.5 flex min-w-0 flex-1 items-center text-sm font-medium")}
      >
        {title !== undefined ? (
          <div data-header-title="" className="flex min-w-0 items-center gap-2.5">
            {title}
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-2.5 group-has-data-header-title/title:hidden">
            <span className="truncate">{pageTitle(pathname) ? t(pageTitle(pathname)) : ""}</span>
            {/* The count joins the title when it arrives; nothing sits after it to move. */}
            <React.Suspense fallback={null}>
              <TitleCount pathname={pathname} />
            </React.Suspense>
          </div>
        )}
      </div>

      {sidebarOpen ? null : <SearchField />}
      <div
        ref={actions === undefined ? setActions : undefined}
        data-header-actions=""
        className="group/actions flex max-w-full shrink-0 flex-wrap items-center gap-2 empty:hidden"
      >
        {actions !== undefined ? (
          actions
        ) : (
          <>
            {(pasteList || shared || collection) && <ViewToggle value={view} onChange={setView} />}
            {pasteList && <ImportGistButton />}
            {pathname === "/collections" && <NewCollectionButton existing={collections} />}
            {pathname === "/secrets" && (
              <Button size="lg" render={<Link href="/secrets/new" />} nativeButton={false}>
                <PlusIcon />
                {secretsT("new_group")}
              </Button>
            )}
            {collection && (
              <div
                data-header-actions-fallback=""
                className="contents group-has-data-header-actions-content/actions:hidden"
              >
                <Button
                  variant="ghost"
                  size="icon"
                  disabled
                  className="disabled:opacity-100"
                  aria-label={t("actions")}
                >
                  <MoreHorizontalIcon />
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      <span
        aria-hidden="true"
        className="hidden h-5 w-px bg-border group-has-[[data-header-actions]:not(:empty)]/header:block"
      />
      <NotificationsMenu className={`${iconButtonClass} border border-border`} />
    </header>
  )
}

// How many items a list page holds, next to its title.
function TitleCount({ pathname }: { pathname: string }) {
  const locale = useLocale()
  const { sidebar, collections, trashCount } = useShellData()
  const counts: Record<string, number> = {
    "/pastes": sidebar.counts.pastes,
    "/starred": sidebar.counts.starred,
    "/shared": sidebar.counts.shared,
    "/collections": collections.length,
    "/trash": trashCount,
  }
  const count = counts[pathname]
  if (count === undefined) return null
  return (
    <span className="shrink-0 rounded-sm bg-muted px-1.5 py-px text-xs font-normal text-muted-foreground tabular-nums">
      {formatNumber(count, locale)}
    </span>
  )
}

// The sidebar's Search button is the usual way in; with the sidebar hidden this field stands in.
function SearchField() {
  const t = useTranslations("Workspace")
  const { open } = useCommandMenu()
  return (
    <button
      type="button"
      onClick={open}
      className="rounded-lg flex h-9 w-72 shrink-0 items-center gap-2 border border-border bg-background pr-2 pl-2.5 text-[13px] text-muted-foreground outline-none hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <SearchIcon className="size-3.5" />
      {t("search_pastes_collections")}
      <ShortcutKeys id="command-menu" className="ml-auto border border-border" />
    </button>
  )
}

export function SidebarToggle({
  onToggle,
  open,
  className,
}: {
  onToggle: () => void
  open: boolean
  className?: string
}) {
  const t = useTranslations("Workspace")
  const label = useShortcutLabel("toggle-sidebar")
  return (
    <Tooltip>
      <TooltipTrigger
        className={`${iconButtonClass} text-foreground/75 hover:text-foreground ${className ?? ""}`}
        onClick={onToggle}
        aria-label={open ? t("hide_sidebar") : t("show_sidebar")}
        aria-expanded={open}
      >
        <PanelLeftIcon />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

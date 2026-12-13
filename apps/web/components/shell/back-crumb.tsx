"use client"

import { ChevronLeftIcon } from "lucide-react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import * as React from "react"
import {
  advanceTrail,
  labelFromDocumentTitle,
  parseTrail,
  previousPage,
  type Trail,
  type TrailPage,
} from "./nav-trail"

const STORAGE_KEY = "sniptide:nav-trail"

export interface Crumb {
  href: string
  label: string
}

const TrailContext = React.createContext<Trail | null>(null)

function currentHref(path: string) {
  // On a push the URL still shows the page being left while the next one renders, so the query
  // only belongs to `path` when the location already matches it.
  return window.location.pathname === path ? `${path}${window.location.search}` : path
}

// Follows client navigations through the signed-in app and remembers, per tab, which page led to
// the current one. The server renders without a trail, so the breadcrumb starts at its fallback
// and switches to the previous page once the saved trail is read.
export function NavTrailProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [trail, setTrail] = React.useState<Trail | null>(null)

  // Moving to a new page updates the trail in the same render, so the breadcrumb never shows the
  // page before's crumb on the new page.
  let shown = trail
  if (trail && trail.current.path !== pathname) {
    shown = advanceTrail(trail, { path: pathname, href: currentHref(pathname) })
    setTrail(shown)
  }

  // Picks up the trail saved before a reload, or before leaving the app for a public page.
  React.useEffect(() => {
    const saved = parseTrail(window.sessionStorage.getItem(STORAGE_KEY))
    const here = { path: window.location.pathname, href: currentHref(window.location.pathname) }
    const start: Trail = saved
      ? advanceTrail(saved, here)
      : { current: { ...here, label: "" }, pages: [] }
    setTrail({
      ...start,
      current: { ...start.current, label: labelFromDocumentTitle(document.title) },
    })
  }, [])

  // Keeps the current page's label and query in step with the page, so leaving it records the
  // title it showed and the filters it had.
  React.useEffect(() => {
    const update = () =>
      setTrail((value) => {
        if (!value || value.current.path !== window.location.pathname) return value
        const label = labelFromDocumentTitle(document.title) || value.current.label
        const href = currentHref(value.current.path)
        if (label === value.current.label && href === value.current.href) return value
        return { ...value, current: { ...value.current, label, href } }
      })
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    window.addEventListener("popstate", update)
    return () => {
      observer.disconnect()
      window.removeEventListener("popstate", update)
    }
  }, [])

  React.useEffect(() => {
    if (!trail) return
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(trail))
    } catch {
      // Storage can be full or blocked; the trail still works for this visit.
    }
  }, [trail])

  return <TrailContext.Provider value={shown}>{children}</TrailContext.Provider>
}

// The page the person came from, or `fallback` when they arrived from outside the app, such as
// through a direct link or a fresh tab.
export function useBackCrumb(fallback: Crumb): Crumb {
  const previous: TrailPage | null = previousPage(React.useContext(TrailContext))
  return previous ? { href: previous.href, label: previous.label } : fallback
}

// The phone's "‹ Back" link at the leading edge of a top bar.
export function MobileBackLink({ fallback, className }: { fallback: Crumb; className?: string }) {
  const crumb = useBackCrumb(fallback)
  return (
    <Link
      href={crumb.href}
      className={`flex h-10 min-w-0 items-center gap-0.5 rounded-lg pr-2 text-[17px] leading-[22px] text-link outline-none focus-visible:ring-2 focus-visible:ring-ring/40 ${className ?? ""}`}
    >
      <ChevronLeftIcon aria-hidden className="size-6 shrink-0" strokeWidth={2} />
      <span className="truncate">{crumb.label}</span>
    </Link>
  )
}

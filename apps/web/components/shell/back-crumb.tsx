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
} from "./nav-trail"
import { createStore, type Store, useStore } from "./store"

const STORAGE_KEY = "sniptide:nav-trail"

export interface Crumb {
  href: string
  label: string
}

// The trail lives in a store, so only the breadcrumb re-renders when it changes. Updating a
// context at the shell's root would reach screens that are still hydrating and make React drop
// their server HTML and render them again.
type TrailStore = Store<Trail | null>
const emptyStore: TrailStore = createStore<Trail | null>(null)
const TrailContext = React.createContext<TrailStore>(emptyStore)

function currentHref(path: string) {
  // Only a location that already shows `path` says which query belongs to it.
  return window.location.pathname === path ? `${path}${window.location.search}` : path
}

// Follows client navigations through the signed-in app and remembers, per tab, which page led to
// the current one. The server renders without a trail, so the breadcrumb starts at its fallback
// and switches to the previous page once the saved trail is read.
export function NavTrailProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [store] = React.useState(() => createStore<Trail | null>(null))

  // Picks up the trail saved before a reload, or before leaving the app for a public page, and
  // saves every change for the next one.
  React.useEffect(() => {
    const saved = parseTrail(window.sessionStorage.getItem(STORAGE_KEY))
    const here = { path: window.location.pathname, href: currentHref(window.location.pathname) }
    const start: Trail = saved
      ? advanceTrail(saved, here)
      : { current: { ...here, label: "" }, pages: [] }
    store.set({
      ...start,
      current: { ...start.current, label: labelFromDocumentTitle(document.title) },
    })
    const save = () => {
      try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store.get()))
      } catch {
        // Storage can be full or blocked; the trail still works for this visit.
      }
    }
    save()
    return store.subscribe(save)
  }, [store])

  // Moving to a new page updates the trail before the browser paints it, so the new page never
  // shows the crumb of the page before.
  React.useLayoutEffect(() => {
    const trail = store.get()
    if (trail && trail.current.path !== pathname) {
      store.set(advanceTrail(trail, { path: pathname, href: currentHref(pathname) }))
    }
  }, [pathname, store])

  // Keeps the current page's label and query in step with the page, so leaving it records the
  // title it showed and the filters it had.
  React.useEffect(() => {
    const update = () => {
      const value = store.get()
      if (!value || value.current.path !== window.location.pathname) return
      const label = labelFromDocumentTitle(document.title) || value.current.label
      const href = currentHref(value.current.path)
      if (label === value.current.label && href === value.current.href) return
      store.set({ ...value, current: { ...value.current, label, href } })
    }
    update()
    const observer = new MutationObserver(update)
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    window.addEventListener("popstate", update)
    return () => {
      observer.disconnect()
      window.removeEventListener("popstate", update)
    }
  }, [store])

  return <TrailContext.Provider value={store}>{children}</TrailContext.Provider>
}

// The page the person came from, or `fallback` when they arrived from outside the app, such as
// through a direct link or a fresh tab.
export function useBackCrumb(fallback: Crumb): Crumb {
  const previous = previousPage(useStore(React.useContext(TrailContext)))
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

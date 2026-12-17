"use client"

import { cn } from "@sniptide/ui/lib/utils"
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

type TrailStore = Store<Trail | null>
const emptyStore: TrailStore = createStore<Trail | null>(null)
const TrailContext = React.createContext<TrailStore>(emptyStore)

function currentHref(path: string) {
  return window.location.pathname === path ? `${path}${window.location.search}` : path
}

export function NavTrailProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [store] = React.useState(() => createStore<Trail | null>(null))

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
      } catch {}
    }
    save()
    return store.subscribe(save)
  }, [store])

  React.useLayoutEffect(() => {
    const trail = store.get()
    if (trail && trail.current.path !== pathname) {
      store.set(advanceTrail(trail, { path: pathname, href: currentHref(pathname) }))
    }
  }, [pathname, store])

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

export function useBackCrumb(fallback: Crumb): Crumb {
  const previous = previousPage(useStore(React.useContext(TrailContext)))
  return previous ? { href: previous.href, label: previous.label } : fallback
}

export function MobileBackLink({ fallback, className }: { fallback: Crumb; className?: string }) {
  const crumb = useBackCrumb(fallback)
  return (
    <Link
      href={crumb.href}
      className={cn(
        "flex h-10 min-w-0 items-center gap-0.5 rounded-lg pe-2 text-[17px] leading-[22px] text-link outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        className,
      )}
    >
      <ChevronLeftIcon aria-hidden className="size-6 shrink-0" strokeWidth={2} />
      <span className="truncate">{crumb.label}</span>
    </Link>
  )
}

export interface TrailPage {
  path: string

  href: string
  label: string
}

export interface Trail {
  current: TrailPage

  pages: TrailPage[]
}

const MAX_PAGES = 20
const TITLE_SUFFIX = " · Sniptide"

function isTransient(path: string) {
  return path === "/new" || /^\/pastes\/[^/]+\/edit$/.test(path)
}

export function labelFromDocumentTitle(title: string) {
  const trimmed = title.trim()
  if (!trimmed.endsWith(TITLE_SUFFIX)) return ""
  return trimmed.slice(0, -TITLE_SUFFIX.length).trim()
}

export function advanceTrail(trail: Trail, next: { path: string; href: string }): Trail {
  if (next.path === trail.current.path) {
    return { ...trail, current: { ...trail.current, href: next.href } }
  }
  const leaving = trail.current
  const pages =
    leaving.label && !isTransient(leaving.path) ? [...trail.pages, leaving] : [...trail.pages]
  let index = pages.length - 1
  while (index >= 0 && pages[index]?.path !== next.path) index--
  const kept = index === -1 ? pages : pages.slice(0, index)
  const label = index === -1 ? "" : (pages[index]?.label ?? "")
  return {
    current: { path: next.path, href: next.href, label },
    pages: kept.slice(-MAX_PAGES),
  }
}

export function previousPage(trail: Trail | null) {
  return trail?.pages.at(-1) ?? null
}

export function parseTrail(value: string | null): Trail | null {
  if (!value) return null
  try {
    const data = JSON.parse(value) as Partial<Trail>
    const isPage = (page: unknown): page is TrailPage =>
      typeof page === "object" &&
      page !== null &&
      typeof (page as TrailPage).path === "string" &&
      typeof (page as TrailPage).href === "string" &&
      typeof (page as TrailPage).label === "string" &&
      (page as TrailPage).href.startsWith("/") &&
      !(page as TrailPage).href.startsWith("//")
    if (!isPage(data.current) || !Array.isArray(data.pages)) return null
    return { current: data.current, pages: data.pages.filter(isPage).slice(-MAX_PAGES) }
  } catch {
    return null
  }
}

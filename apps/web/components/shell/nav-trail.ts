// The trail of app pages that led to the current one, which the top bar's breadcrumb and the
// phone's back link point at. It follows where the person came from rather than a fixed
// hierarchy, so a paste opened from a collection leads back to that collection.

export interface TrailPage {
  // Path without the query string, which decides whether two pages are the same page.
  path: string
  // Path with the query string, so going back keeps the list's filters and sort.
  href: string
  label: string
}

export interface Trail {
  current: TrailPage
  // Earlier pages, oldest first. The last one is the page the breadcrumb leads back to.
  pages: TrailPage[]
}

const MAX_PAGES = 20
const TITLE_SUFFIX = " · Sniptide"

// The editor is a form the person leaves once they save or cancel, so it never becomes a page to
// return to: after Done the paste leads back to wherever the paste was opened from.
function isTransient(path: string) {
  return path === "/new" || /^\/pastes\/[^/]+\/edit$/.test(path)
}

// Pages name themselves "<Title> · Sniptide" in every locale, which gives a translated label for
// any page, including ones whose title comes from data such as a paste or a collection.
export function labelFromDocumentTitle(title: string) {
  const trimmed = title.trim()
  if (!trimmed.endsWith(TITLE_SUFFIX)) return ""
  return trimmed.slice(0, -TITLE_SUFFIX.length).trim()
}

// The trail after moving from `trail.current` to `next`. Arriving at a page already on the trail,
// by the breadcrumb, the browser's back button or a link, returns to that point of the trail, so
// two pages never lead back to each other.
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

// Reads a trail saved in sessionStorage, dropping anything that does not have the expected shape.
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
      // Only same-origin app paths, so a saved trail can never link elsewhere.
      (page as TrailPage).href.startsWith("/") &&
      !(page as TrailPage).href.startsWith("//")
    if (!isPage(data.current) || !Array.isArray(data.pages)) return null
    return { current: data.current, pages: data.pages.filter(isPage).slice(-MAX_PAGES) }
  } catch {
    return null
  }
}

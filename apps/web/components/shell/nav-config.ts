import { FileTextIcon, FolderIcon, HouseIcon, type LucideIcon } from "lucide-react"

export interface NavItem {
  href: string
  label: string
  icon: LucideIcon
}

export const mobileTabs: (NavItem & { match: string[] })[] = [
  { href: "/dashboard", label: "home", icon: HouseIcon, match: ["/dashboard"] },
  { href: "/pastes", label: "pastes", icon: FileTextIcon, match: ["/pastes"] },
  {
    href: "/library",
    label: "library",
    icon: FolderIcon,
    match: [
      "/library",
      "/starred",
      "/shared",
      "/collections",
      "/secrets",
      "/trash",
      "/analytics",
      "/settings",
    ],
  },
]

const libraryScreens = new Set([
  "/starred",
  "/shared",
  "/collections",
  "/secrets",
  "/trash",
  "/analytics",
  "/settings",
])

export function backToLibrary(pathname: string) {
  return libraryScreens.has(pathname) || /^\/collections\/[^/]+$/.test(pathname)
}

export function isActivePath(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`)
}

function isPasteScreen(pathname: string) {
  return /^\/pastes\/[^/]+/.test(pathname)
}

export function normalizeAppPath(pathname: string) {
  if (!pathname.startsWith("/dev/ui-stress/")) return pathname
  const screen = pathname.split("/").at(-1)
  return screen === "editor" ? "/new" : `/${screen}`
}

export function hasPageTopBar(pathname: string) {
  const normalized = normalizeAppPath(pathname)
  return normalized === "/new" || isPasteScreen(normalized)
}

export function mobileChrome(pathname: string) {
  const pasteScreen = isPasteScreen(pathname)
  const editor = isActivePath(pathname, "/new") || pasteScreen

  const secretEditor = isActivePath(pathname, "/secrets/new")

  return {
    topBar: !editor,
    tabBar: !editor && !secretEditor,
  }
}

const pageTitles: Record<string, string> = {
  dashboard: "dashboard",
  analytics: "analytics",
  pastes: "my_pastes",
  starred: "starred",
  shared: "shared_with_me",
  trash: "trash",
  new: "new_paste",
  settings: "settings",
  collections: "collections",
  secrets: "secrets",
  templates: "paste_templates",
  library: "library",
}

export function pageTitle(pathname: string) {
  const [section = "", ...rest] = pathname.split("/").filter(Boolean)
  if (rest.length > 0) return ""
  return pageTitles[section] ?? ""
}

export function fallbackCrumb(pathname: string) {
  if (/^\/collections\/[^/]+$/.test(pathname)) return { href: "/collections", label: "collections" }
  if (/^\/secrets\/.+$/.test(pathname)) return { href: "/secrets", label: "secrets" }
  return { href: "/dashboard", label: "workspace" }
}

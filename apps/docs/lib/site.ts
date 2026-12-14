export const docsRoute = "/"

export const gitHubUrl = "https://github.com/Dino-Kupinic/sniptide"
export const releasesUrl = `${gitHubUrl}/releases`

export const marketingUrl = "https://sniptide.com"
export const xUrl = "https://x.com/sniptide"

export const siteName = "Sniptide docs"
export const siteDescription = "Guides and concepts for Sniptide, the self-hostable pastebin."

const DEFAULT_SITE_URL = "https://docs.sniptide.com"

export function siteUrl() {
  return (process.env.SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, "")
}

export function absoluteUrl(path: string) {
  return path === "/" ? siteUrl() : `${siteUrl()}${path}`
}

export function ogImagePath(slugs: string[]) {
  return `/og/${[...slugs, "image.png"].join("/")}`
}

const DEFAULT_APP_URL = "https://app.sniptide.com"

export function appUrl() {
  return (process.env.APP_URL?.trim() || DEFAULT_APP_URL).replace(/\/+$/, "")
}

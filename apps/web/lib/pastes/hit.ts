import { userAgent } from "next/server"

// What a request says about the visitor, for the analytics events (events.ts). Everything here is
// read off the request's headers and kept coarse on purpose: a device class, the referrer's host
// and a country. Pure functions, so they're tested without a database.

const DEVICES = ["desktop", "mobile", "cli"] as const
export type Device = (typeof DEVICES)[number]

// Link unfurlers and search crawlers are caught by Next's list; this adds the headless browsers
// and uptime checkers that pass for people, and the prefetches browsers make before anyone has
// looked at the page.
const AUTOMATED = /headless|lighthouse|pagespeed|pingdom|uptimerobot|statuscake|monitor/i
const PREFETCH_RE = /prefetch|prerender/i
const IPV4_RE = /^\d+(\.\d+){3}$/
const COUNTRY_RE = /^[A-Z]{2}$/

// Command-line tools and HTTP libraries. They fetch raw files on purpose, so they count as
// "CLI and API" hits, but they don't read the share page.
const CLI =
  /^(curl|wget|httpie|libwww|python-requests|python-urllib|aiohttp|httpx|go-http-client|node-fetch|node\/|undici|bun\/|deno\/|axios|got|okhttp|java\/|php|ruby|postmanruntime|insomnia|powershell)/i

interface ParsedAgent {
  isBot: boolean
  device: Device
}

const MAX_UA_CACHE = 1024
const uaCache = new Map<string, ParsedAgent>()

function parseAgent(agent: string): ParsedAgent {
  const cached = uaCache.get(agent)
  if (cached) return cached
  const parsed = userAgent({ headers: new Headers({ "user-agent": agent }) })
  const type = parsed.device.type
  const entry: ParsedAgent = {
    isBot: parsed.isBot,
    device: type === "mobile" || type === "tablet" ? "mobile" : "desktop",
  }
  if (uaCache.size >= MAX_UA_CACHE) {
    const oldest = uaCache.keys().next().value
    if (oldest !== undefined) uaCache.delete(oldest)
  }
  uaCache.set(agent, entry)
  return entry
}

function prefetching(headers: Headers) {
  if (headers.has("next-router-prefetch") || headers.has("x-moz") || headers.has("x-purpose")) {
    return true
  }
  const purpose = headers.get("purpose")
  if (purpose && PREFETCH_RE.test(purpose)) return true
  const secPurpose = headers.get("sec-purpose")
  return Boolean(secPurpose && PREFETCH_RE.test(secPurpose))
}

// Crawlers, unfurlers, monitors, prefetches and requests with no user agent at all. Nothing from
// these is recorded.
export function isAutomated(headers: Headers) {
  const agent = headers.get("user-agent")?.trim()
  if (!agent) return true
  if (AUTOMATED.test(agent) || prefetching(headers)) return true
  if (CLI.test(agent)) return false
  return parseAgent(agent).isBot
}

export function deviceOf(headers: Headers): Device {
  const agent = headers.get("user-agent")?.trim() ?? ""
  if (CLI.test(agent)) return "cli"
  return parseAgent(agent).device
}

// Someone reading the share page in a browser. A script that fetches the page's HTML isn't a
// reader; the raw route is where those belong.
export function isHumanVisit(headers: Headers) {
  const agent = headers.get("user-agent")?.trim()
  if (!agent || CLI.test(agent) || AUTOMATED.test(agent) || prefetching(headers)) return false
  return !parseAgent(agent).isBot
}

// The host of the Referer header ("news.ycombinator.com"), or null for a direct visit, a
// same-site click, a private-network address or anything that isn't a web page. The path and
// query are dropped: they can carry tokens, and a host is all the page shows.
export function referrerHost(referer: string | null, ownHosts: Iterable<string>) {
  if (!referer) return null
  let url: URL
  try {
    url = new URL(referer)
  } catch {
    return null
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null

  const host = url.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "")
  // IPv4 and IPv6 literals (the URL parser keeps brackets on the latter).
  if (!host.includes(".") || host.startsWith("[") || IPV4_RE.test(host)) return null
  if (host.length > 100) return null

  for (const own of ownHosts) {
    const name = own
      .split(":")[0]
      ?.toLowerCase()
      .replace(/^www\./, "")
    if (name === host) return null
  }
  return host
}

// The visitor's country as a CDN reports it (Cloudflare, Vercel or CloudFront), uppercase ISO
// 3166-1 alpha-2. Without one of those in front, there is no country: the app doesn't look
// addresses up itself.
export function countryOf(headers: Headers) {
  const value =
    headers.get("cf-ipcountry") ??
    headers.get("x-vercel-ip-country") ??
    headers.get("cloudfront-viewer-country")
  const code = value?.trim().toUpperCase()
  // Cloudflare's XX (unknown) and T1 (Tor) aren't countries.
  return code && COUNTRY_RE.test(code) && code !== "XX" ? code : null
}

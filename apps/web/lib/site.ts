import "server-only"

import { headers } from "next/headers"

import { getConfig } from "@/lib/config"

let cachedShareRaw = ""
let cachedShareOrigin: { origin: string; host: string } | null = null
let cachedAppPair = ""
let cachedAppOrigin = ""

export function getSiteOriginFromHeaders(requestHeaders: Headers) {
  const { shareUrl } = getConfig()
  if (shareUrl) {
    if (shareUrl !== cachedShareRaw || !cachedShareOrigin) {
      const url = new URL(shareUrl)
      cachedShareRaw = shareUrl
      cachedShareOrigin = { origin: url.origin, host: url.host }
    }
    return cachedShareOrigin
  }
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000"
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https")
  return { origin: `${protocol}://${host}`, host }
}

export async function getSiteOrigin() {
  const { shareUrl } = getConfig()
  if (shareUrl) {
    if (shareUrl !== cachedShareRaw || !cachedShareOrigin) {
      const url = new URL(shareUrl)
      cachedShareRaw = shareUrl
      cachedShareOrigin = { origin: url.origin, host: url.host }
    }
    return cachedShareOrigin
  }

  return getRequestOrigin()
}

export async function getRequestOrigin() {
  const requestHeaders = await headers()
  const host =
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000"
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https")

  return { origin: `${protocol}://${host}`, host }
}

export function getAppOrigin() {
  const { shareUrl, appUrl } = getConfig()
  if (!shareUrl || !appUrl) return ""
  const pair = `${shareUrl}\0${appUrl}`
  if (pair === cachedAppPair) return cachedAppOrigin
  const app = new URL(appUrl)
  cachedAppPair = pair
  cachedAppOrigin = app.host === new URL(shareUrl).host ? "" : app.origin
  return cachedAppOrigin
}

import "server-only"

import { cookies, headers } from "next/headers"

import { defaultLocale, type Locale, localeCookie, resolveLocale } from "@/lib/i18n/config"

function cookieValue(header: string | null, name: string) {
  for (const part of (header ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=")
    if (key === name) return decodeURIComponent(value.join("="))
  }
  return undefined
}

export async function requestLocale(request?: Request): Promise<Locale> {
  if (request)
    return resolveLocale(
      cookieValue(request.headers.get("cookie"), localeCookie),
      request.headers.get("accept-language"),
    )
  try {
    const [store, requestHeaders] = await Promise.all([cookies(), headers()])
    return resolveLocale(store.get(localeCookie)?.value, requestHeaders.get("accept-language"))
  } catch {
    return defaultLocale
  }
}

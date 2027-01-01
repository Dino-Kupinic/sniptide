import { afterEach, expect, test } from "bun:test"

import { NextRequest } from "next/server"

import {
  CDN_CACHE_HEADER,
  cdnCacheHeaders,
  EDGE_CACHE_HEADER,
  EDGE_MARK_HEADER,
  edgeCachedUrls,
  edgeCacheTtl,
  isEdgeCacheable,
  isGuestNewEdgeCacheable,
} from "@/lib/edge-cache"
import { proxy } from "@/proxy"

const ttl = 300

function request(path: string, headers: Record<string, string> = {}, method = "GET") {
  return new NextRequest(`https://sniptide.test${path}`, {
    method,
    headers: { "accept-language": "en-US,en;q=0.9", ...headers },
  })
}

afterEach(() => {
  delete process.env.EDGE_CACHE_TTL
  delete process.env.DEMO_MODE
})

test("the TTL is off unless set to a positive whole number, and capped at a day", () => {
  expect(edgeCacheTtl({})).toBe(0)
  expect(edgeCacheTtl({ EDGE_CACHE_TTL: "0" })).toBe(0)
  expect(edgeCacheTtl({ EDGE_CACHE_TTL: "1.5" })).toBe(0)
  expect(edgeCacheTtl({ EDGE_CACHE_TTL: "abc" })).toBe(0)
  expect(edgeCacheTtl({ EDGE_CACHE_TTL: " 120 " })).toBe(120)
  expect(edgeCacheTtl({ EDGE_CACHE_TTL: "999999" })).toBe(86_400)
})

test("an anonymous English visit to a share page or embed is cacheable", () => {
  expect(isEdgeCacheable(request("/k7Qe2x"), ttl)).toBe(true)
  expect(isEdgeCacheable(request("/k7Qe2x/embed"), ttl)).toBe(true)
  expect(isEdgeCacheable(request("/@dino/notes"), ttl)).toBe(true)
  expect(isEdgeCacheable(request("/k7Qe2x", {}, "HEAD"), ttl)).toBe(true)
  expect(isEdgeCacheable(request("/k7Qe2x", { "accept-language": "" }), ttl)).toBe(true)
})

test("anything that can change the response for one visitor is not cacheable", () => {
  expect(isEdgeCacheable(request("/k7Qe2x"), 0)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x", {}, "POST"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x?file=a.ts"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x/raw"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x/preview"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x/print"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/copyright"), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x", { rsc: "1" }), ttl)).toBe(false)
  expect(isEdgeCacheable(request("/k7Qe2x", { "accept-language": "de-AT,de;q=0.9" }), ttl)).toBe(
    false,
  )
  for (const cookie of [
    "better-auth.session_token=abc",
    "__Secure-better-auth.session_token=abc",
    "sniptide_unlock_k7Qe2x=token",
    "sniptide-locale=en",
  ]) {
    expect(isEdgeCacheable(request("/k7Qe2x", { cookie: `other=1; ${cookie}` }), ttl)).toBe(false)
  }
  expect(isEdgeCacheable(request("/k7Qe2x", { cookie: "sniptide_consent=granted" }), ttl)).toBe(
    true,
  )
})

test("the proxy marks cacheable share pages and tells the page to count with a beacon", () => {
  process.env.EDGE_CACHE_TTL = "120"
  const response = proxy(request("/k7Qe2x"))
  expect(response.headers.get(CDN_CACHE_HEADER)).toBe("max-age=120, stale-while-revalidate=86400")
  expect(response.headers.get(EDGE_MARK_HEADER)).toBe("1")
  expect(response.headers.get(`x-middleware-request-${EDGE_CACHE_HEADER}`)).toBe("1")
})

test("the proxy leaves app pages, Markdown and signed-in visits unmarked", () => {
  process.env.EDGE_CACHE_TTL = "120"
  for (const response of [
    proxy(request("/sign-in")),
    proxy(request("/dashboard")),
    proxy(request("/k7Qe2x", { accept: "text/markdown" })),
    proxy(request("/k7Qe2x", { cookie: "better-auth.session_token=abc" })),
  ]) {
    expect(response.headers.get(CDN_CACHE_HEADER)).toBeNull()
    expect(response.headers.get(EDGE_MARK_HEADER)).toBeNull()
    expect(response.headers.get(`x-middleware-request-${EDGE_CACHE_HEADER}`)).toBeNull()
  }
})

test("the proxy drops a visitor's own copy of the beacon header", () => {
  const off = proxy(request("/k7Qe2x", { [EDGE_CACHE_HEADER]: "1" }))

  expect(off.headers.get("x-middleware-override-headers")).not.toContain(EDGE_CACHE_HEADER)
  expect(off.headers.get("x-middleware-override-headers")).toContain("accept-language")
  expect(off.headers.get(`x-middleware-request-${EDGE_CACHE_HEADER}`)).toBeNull()
  expect(off.headers.get(CDN_CACHE_HEADER)).toBeNull()
})

test("a paste's cached addresses cover every view on every domain once", () => {
  expect(
    edgeCachedUrls("@dino/notes", ["https://sniptide.com", "https://app.sniptide.com", ""]),
  ).toEqual([
    "https://sniptide.com/@dino/notes",
    "https://sniptide.com/@dino/notes/embed",
    "https://sniptide.com/@dino/notes/preview",
    "https://sniptide.com/@dino/notes/raw",
    "https://app.sniptide.com/@dino/notes",
    "https://app.sniptide.com/@dino/notes/embed",
    "https://app.sniptide.com/@dino/notes/preview",
    "https://app.sniptide.com/@dino/notes/raw",
  ])
  expect(edgeCachedUrls("k7Qe2x", ["https://a.test", "https://a.test"])).toHaveLength(4)
})

test("anonymous English GET/HEAD /new is edge-cacheable without setting the share view beacon", () => {
  expect(isGuestNewEdgeCacheable(request("/new"), ttl)).toBe(true)
  expect(isGuestNewEdgeCacheable(request("/new", {}, "HEAD"), ttl)).toBe(true)
  expect(isGuestNewEdgeCacheable(request("/new?template=ts"), ttl)).toBe(false)
  expect(isGuestNewEdgeCacheable(request("/new?claim=1"), ttl)).toBe(false)
  expect(
    isGuestNewEdgeCacheable(request("/new", { cookie: "better-auth.session_token=abc" }), ttl),
  ).toBe(false)
  expect(
    isGuestNewEdgeCacheable(request("/new", { "accept-language": "de-AT,de;q=0.9" }), ttl),
  ).toBe(false)
  expect(isGuestNewEdgeCacheable(request("/new", {}, "POST"), ttl)).toBe(false)

  process.env.EDGE_CACHE_TTL = "120"
  const guest = proxy(request("/new"))
  expect(guest.headers.get(CDN_CACHE_HEADER)).toBe("max-age=120, stale-while-revalidate=86400")
  expect(guest.headers.get(EDGE_MARK_HEADER)).toBe("1")
  expect(guest.headers.get(`x-middleware-request-${EDGE_CACHE_HEADER}`)).toBeNull()

  const signedIn = proxy(request("/new", { cookie: "better-auth.session_token=abc" }))
  expect(signedIn.headers.get(CDN_CACHE_HEADER)).toBeNull()
  expect(signedIn.headers.get(EDGE_MARK_HEADER)).toBeNull()

  process.env.DEMO_MODE = "true"
  const demo = proxy(request("/new"))
  expect(demo.headers.get(CDN_CACHE_HEADER)).toBeNull()
  expect(demo.headers.get(EDGE_MARK_HEADER)).toBeNull()
})

test("cdnCacheHeaders clamps expiring pastes and drops stale-while-revalidate", () => {
  const now = 1_700_000_000_000
  expect(cdnCacheHeaders(300, { expiresAt: now + 45_000, now })).toEqual({
    [CDN_CACHE_HEADER]: "max-age=45",
    [EDGE_MARK_HEADER]: "1",
  })
  expect(cdnCacheHeaders(300, { expiresAt: now + 600_000, now })).toEqual({
    [CDN_CACHE_HEADER]: "max-age=300",
    [EDGE_MARK_HEADER]: "1",
  })
  expect(cdnCacheHeaders(300, { expiresAt: now - 1_000, now })).toEqual({
    [CDN_CACHE_HEADER]: "no-store",
  })
})

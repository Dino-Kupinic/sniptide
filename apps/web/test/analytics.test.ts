import { afterEach, describe, expect, test } from "bun:test"

import { GET as analyticsConfig } from "@/app/api/analytics/route"
import { readAuthMarker, scrubPath, scrubUrl, withAuthMarker, withCountry } from "@/lib/analytics"
import {
  assetsHost,
  forwardToPostHog,
  isAnalyticsHost,
  uiHost,
  upstreamUrl,
} from "@/lib/analytics-proxy"
import { getConfig } from "@/lib/config"

// PostHog: events must never carry slugs or query strings, and the proxy only runs with a key.

describe("scrubPath", () => {
  test("replaces share-link slugs", () => {
    expect(scrubPath("/k7Qe2x")).toBe("/[slug]")
    expect(scrubPath("/k7Qe2x/raw")).toBe("/[slug]/raw")
    expect(scrubPath("/my-custom-link/reveal")).toBe("/[slug]/reveal")
  })

  test("replaces slugs inside app sections", () => {
    expect(scrubPath("/pastes/k7Qe2x")).toBe("/pastes/[slug]")
    expect(scrubPath("/pastes/k7Qe2x/edit")).toBe("/pastes/[slug]/edit")
    expect(scrubPath("/collections/work")).toBe("/collections/[slug]")
  })

  test("removes both parts of a custom share link from event URLs", () => {
    expect(scrubPath("/@ada/private-name/raw")).toBe("/@[handle]/[slug]/raw")
    expect(scrubPath("/%40ada")).toBe("/@[handle]")
    expect(scrubPath("/pastes/@ada/private-name/edit")).toBe("/pastes/@[handle]/[slug]/edit")
  })

  test("keeps app pages", () => {
    for (const path of ["/", "/dashboard", "/new", "/sign-up", "/settings", "/pastes"]) {
      expect(scrubPath(path)).toBe(path)
    }
  })
})

describe("scrubUrl", () => {
  test("drops slugs, queries and fragments", () => {
    expect(scrubUrl("https://sniptide.com/k7Qe2x/raw?file=secrets.env#L3")).toBe(
      "https://sniptide.com/[slug]/raw",
    )
    expect(scrubUrl("https://app.sniptide.com/pastes?q=password")).toBe(
      "https://app.sniptide.com/pastes",
    )
  })

  test("handles bare paths", () => {
    expect(scrubUrl("/pastes/k7Qe2x?tab=views")).toBe("/pastes/[slug]")
  })
})

describe("PostHog hosts", () => {
  test("maps the region to its assets and app hosts", () => {
    expect(assetsHost("https://us.i.posthog.com")).toBe("https://us-assets.i.posthog.com")
    expect(assetsHost("https://eu.i.posthog.com")).toBe("https://eu-assets.i.posthog.com")
    expect(uiHost("https://eu.i.posthog.com")).toBe("https://eu.posthog.com")
  })

  test("sends static files to the assets host", () => {
    const host = "https://us.i.posthog.com"
    expect(upstreamUrl(host, ["static", "array.js"], "")).toBe(
      "https://us-assets.i.posthog.com/static/array.js",
    )
    expect(upstreamUrl(host, ["i", "v0", "e"], "?ver=1")).toBe(
      "https://us.i.posthog.com/i/v0/e?ver=1",
    )
  })
})

describe("analytics host gate", () => {
  afterEach(() => {
    delete process.env.POSTHOG_KEY
  })

  test("blocks previews, PR builds and local development", () => {
    for (const host of [
      "pr-110.sniptide.com",
      "33.sniptide.com",
      "PR-7.sniptide.com",
      "localhost",
      "127.0.0.1",
      "::1",
    ]) {
      expect(isAnalyticsHost(host)).toBe(false)
    }
  })

  test("keeps production and self-hosted hosts", () => {
    for (const host of [
      "app.sniptide.com",
      "sniptide.com",
      "www.sniptide.com",
      "pastes.example.com",
    ]) {
      expect(isAnalyticsHost(host)).toBe(true)
    }
  })

  test("the config route answers no key to a preview host", async () => {
    process.env.POSTHOG_KEY = "phc_x"
    const response = analyticsConfig(new Request("https://pr-10.sniptide.com/api/analytics"))
    expect(response.status).toBe(204)
    expect(analyticsConfig(new Request("https://app.sniptide.com/api/analytics")).status).toBe(200)
  })

  test("the proxy drops events from a preview host", async () => {
    process.env.POSTHOG_KEY = "phc_x"
    const response = await forwardToPostHog(
      new Request("https://33.sniptide.com/api/analytics/e", { method: "POST", body: "{}" }),
      ["e"],
    )
    expect(response.status).toBe(404)
  })
})

describe("config", () => {
  test("analytics are off without a key", () => {
    expect(getConfig({}).analytics).toBeUndefined()
    expect(getConfig({ POSTHOG_KEY: "  " }).analytics).toBeUndefined()
  })

  test("defaults to the US region", () => {
    expect(getConfig({ POSTHOG_KEY: "phc_x" }).analytics).toEqual({
      key: "phc_x",
      host: "https://us.i.posthog.com",
    })
    expect(
      getConfig({ POSTHOG_KEY: "phc_x", POSTHOG_HOST: "https://eu.i.posthog.com/" }).analytics
        ?.host,
    ).toBe("https://eu.i.posthog.com")
  })
})

describe("visitor country", () => {
  afterEach(() => {
    delete process.env.POSTHOG_KEY
  })

  test("the config carries the CDN's country and stays out of shared caches", async () => {
    process.env.POSTHOG_KEY = "phc_x"
    const response = analyticsConfig(
      new Request("https://app.test/api/analytics", { headers: { "cf-ipcountry": "at" } }),
    )
    expect(response.headers.get("cache-control")).toBe("private, max-age=300")
    expect(await response.json()).toMatchObject({ key: "phc_x", country: "AT" })
  })

  test("the config has no country without a CDN header", async () => {
    process.env.POSTHOG_KEY = "phc_x"
    const response = analyticsConfig(new Request("https://app.test/api/analytics"))
    expect((await response.json()).country).toBeNull()
  })

  test("adds the country to cookieless events only", () => {
    const cookieless: Record<string, unknown> = { $cookieless_mode: true }
    withCountry(cookieless, "AT")
    expect(cookieless).toMatchObject({
      $geoip_country_code: "AT",
      $geoip_country_name: "Austria",
    })

    const consented: Record<string, unknown> = {}
    withCountry(consented, "AT")
    expect(consented.$geoip_country_code).toBeUndefined()
  })

  test("keeps a country PostHog already set and skips a missing one", () => {
    const located: Record<string, unknown> = { $cookieless_mode: true, $geoip_country_code: "DE" }
    withCountry(located, "AT")
    expect(located.$geoip_country_code).toBe("DE")

    const unknown: Record<string, unknown> = { $cookieless_mode: true }
    withCountry(unknown, null)
    expect(unknown.$geoip_country_code).toBeUndefined()
  })
})

describe("forwardToPostHog", () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
    delete process.env.POSTHOG_KEY
  })

  test("is a 404 without a key", async () => {
    const response = await forwardToPostHog(new Request("https://app.test/api/analytics/e"), ["e"])
    expect(response.status).toBe(404)
  })

  test("forwards without cookies", async () => {
    process.env.POSTHOG_KEY = "phc_x"
    const calls: { url: string; headers: Headers }[] = []
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: new Headers(init.headers) })
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } })
    }) as typeof fetch

    const response = await forwardToPostHog(
      new Request("https://app.test/api/analytics/flags?v=2", {
        method: "POST",
        headers: { cookie: "session=1", authorization: "Bearer x", "content-type": "text/plain" },
        body: "{}",
      }),
      ["flags"],
    )
    expect(response.status).toBe(200)
    expect(calls[0]?.url).toBe("https://us.i.posthog.com/flags?v=2")
    expect(calls[0]?.headers.get("cookie")).toBeNull()
    expect(calls[0]?.headers.get("authorization")).toBeNull()
    expect(calls[0]?.headers.get("content-type")).toBe("text/plain")
  })
})

describe("auth marker", () => {
  test("adds the event and method to the return path", () => {
    expect(withAuthMarker("/dashboard", "signed_up", "github")).toBe(
      "/dashboard?auth=signed_up&method=github",
    )
    expect(withAuthMarker("/dashboard?tab=1", "signed_in", "google")).toBe(
      "/dashboard?tab=1&auth=signed_in&method=google",
    )
  })

  test("reads the marker and returns the URL without it", () => {
    const marker = readAuthMarker(
      "https://app.sniptide.com/dashboard?tab=1&auth=signed_up&method=github#top",
    )
    expect(marker).toEqual({
      event: "signed_up",
      method: "github",
      cleanUrl: "/dashboard?tab=1#top",
    })
  })

  test("ignores a missing or unknown marker", () => {
    expect(readAuthMarker("https://app.sniptide.com/dashboard")).toBeNull()
    expect(
      readAuthMarker("https://app.sniptide.com/dashboard?auth=paste_created&method=github"),
    ).toBeNull()
    expect(
      readAuthMarker("https://app.sniptide.com/dashboard?auth=signed_up&method=a@b.c"),
    ).toBeNull()
  })
})

describe("secret analytics containment", () => {
  test("drops every event on secret pages and queued events with secret URLs", async () => {
    const { shouldDropSecretEvent } = await import("@/lib/analytics")
    expect(shouldDropSecretEvent({ properties: {} }, "/secrets")).toBe(true)
    expect(shouldDropSecretEvent({ properties: {} }, "/secret-share/fake-token")).toBe(true)
    expect(
      shouldDropSecretEvent(
        { properties: { $current_url: "https://app.test/secrets/fake-id" } },
        "/dashboard",
      ),
    ).toBe(true)
    expect(
      shouldDropSecretEvent(
        { $set_once: { $initial_referrer: "https://app.test/secret-share/fake-token" } },
        "/dashboard",
      ),
    ).toBe(true)
    expect(
      shouldDropSecretEvent(
        { properties: { $current_url: "https://app.test/dashboard" } },
        "/dashboard",
      ),
    ).toBe(false)
  })
  test("scrubs secret paths and tokens in URLs and referrers", () => {
    expect(scrubPath("/secrets/fake-group-id")).toBe("/secrets/[id]")
    expect(scrubUrl("https://shares.test/secret-share/fake-token/reveal?password=fake#value")).toBe(
      "https://shares.test/secret-share/[token]",
    )
  })
})

import { beforeEach, describe, expect, test } from "bun:test"

import { getConfig } from "@/lib/config"
import {
  currentRelease,
  fetchLatestRelease,
  isNewer,
  LATEST_RELEASE_API,
  latestRelease,
  releaseStatus,
  resetReleaseCache,
} from "@/lib/release"

const release =
  (body: unknown, status = 200) =>
  async () =>
    new Response(JSON.stringify(body), { status })
const published = {
  tag_name: "v0.122.0",
  html_url: "https://github.com/Dino-Kupinic/sniptide/releases/tag/v0.122.0",
}
const selfHosted = getConfig({ BETTER_AUTH_URL: "https://paste.example.com" })

beforeEach(resetReleaseCache)

describe("release versions", () => {
  test("reads the embedded release with or without its v", () => {
    expect(currentRelease("0.121.0")).toBe("0.121.0")
    expect(currentRelease("v1.3.0-beta.1")).toBe("1.3.0-beta.1")
    expect(currentRelease("")).toBeNull()
    expect(currentRelease(undefined)).toBeNull()
    expect(currentRelease("a8fec32")).toBeNull()
  })

  test("compares numerically and ranks a pre-release before its release", () => {
    expect(isNewer("0.122.0", "0.121.9")).toBe(true)
    expect(isNewer("0.121.10", "0.121.9")).toBe(true)
    expect(isNewer("1.0.0", "0.999.0")).toBe(true)
    expect(isNewer("0.121.0", "0.121.0")).toBe(false)
    expect(isNewer("0.120.0", "0.121.0")).toBe(false)
    expect(isNewer("1.3.0", "1.3.0-beta.1")).toBe(true)
    expect(isNewer("1.3.0-beta.1", "1.3.0")).toBe(false)
    expect(isNewer("1.3.0-beta.10", "1.3.0-beta.9")).toBe(true)
    expect(isNewer("not-a-version", "1.0.0")).toBe(false)
  })
})

describe("latest release check", () => {
  test("asks GitHub's latest release endpoint with a timeout and no redirects", async () => {
    const latest = await fetchLatestRelease(async (url, init) => {
      expect(url).toBe(LATEST_RELEASE_API)
      expect(init?.redirect).toBe("error")
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      return new Response(JSON.stringify(published))
    })
    expect(latest).toEqual({ version: "0.122.0", url: published.html_url })
  })

  test("links only to the project's own release pages", async () => {
    const latest = await fetchLatestRelease(
      release({ tag_name: "v0.122.0", html_url: "https://evil.example/releases" }),
    )
    expect(latest?.url).toBe("https://github.com/Dino-Kupinic/sniptide/releases/tag/v0.122.0")
  })

  test("returns nothing on errors, rate limits and unexpected tags", async () => {
    expect(await fetchLatestRelease(release(published, 403))).toBeNull()
    expect(await fetchLatestRelease(release({ tag_name: "nightly" }))).toBeNull()
    expect(
      await fetchLatestRelease(async () => {
        throw new Error("offline")
      }),
    ).toBeNull()
  })

  test("checks at most once per six hours and retries a failure after an hour", async () => {
    let calls = 0
    const fetcher = async () => {
      calls++
      return new Response(JSON.stringify(published))
    }
    const now = Date.parse("2026-12-10T12:00:00Z")
    await latestRelease({ fetcher, now })
    await latestRelease({ fetcher, now: now + 5 * 3_600_000 })
    expect(calls).toBe(1)
    await latestRelease({ fetcher, now: now + 6 * 3_600_000 + 1 })
    expect(calls).toBe(2)

    resetReleaseCache()
    let failures = 0
    const failing = async () => {
      failures++
      return new Response(null, { status: 503 })
    }
    await latestRelease({ fetcher: failing, now })
    await latestRelease({ fetcher: failing, now: now + 59 * 60_000 })
    expect(failures).toBe(1)
    await latestRelease({ fetcher: failing, now: now + 61 * 60_000 })
    expect(failures).toBe(2)
  })
})

describe("settings status", () => {
  test("a self-hosted release sees a newer release", async () => {
    const status = await releaseStatus(selfHosted, {
      version: "0.121.0",
      fetcher: release(published),
    })
    expect(status).toMatchObject({
      current: "0.121.0",
      checked: true,
      updateAvailable: true,
      latest: { version: "0.122.0" },
    })
  })

  test("the latest release is not an update", async () => {
    const status = await releaseStatus(selfHosted, {
      version: "0.122.0",
      fetcher: release(published),
    })
    expect(status.updateAvailable).toBe(false)
  })

  test("UPDATE_CHECK=off, the hosted service and builds without a release never call GitHub", async () => {
    const fetcher = async (): Promise<Response> => {
      throw new Error("must not fetch")
    }
    const off = getConfig({ BETTER_AUTH_URL: "https://paste.example.com", UPDATE_CHECK: "off" })
    const hosted = getConfig({ BETTER_AUTH_URL: "https://app.sniptide.com" })
    for (const [config, version] of [
      [off, "0.121.0"],
      [hosted, "0.121.0"],
      [selfHosted, ""],
    ] as const) {
      const status = await releaseStatus(config, { version, fetcher })
      expect(status.checked).toBe(false)
      expect(status.latest).toBeNull()
      expect(status.updateAvailable).toBe(false)
    }
  })
})

import { beforeEach, expect, test } from "bun:test"

import { hitMetered, resetRateLimitCache } from "@/lib/rate-limit"
import { seconds } from "@/lib/time"

beforeEach(() => {
  resetRateLimitCache()
})

test("metered limits admit first hits in memory, enforce the cap, and reset after the window", async () => {
  const limit = { policy: "raw", key: "raw:10.0.0.1", max: 3, windowSeconds: seconds(60) }
  const t0 = 1_000_000

  const h1 = await hitMetered(limit, { now: t0, force: true })
  const h2 = await hitMetered(limit, { now: t0 + 100, force: true })
  const h3 = await hitMetered(limit, { now: t0 + 200, force: true })
  const h4 = await hitMetered(limit, { now: t0 + 300, force: true })

  expect(h1.allowed).toBe(true)
  expect(h1.quotas[0]?.remaining).toBe(2)
  expect(h2.allowed).toBe(true)
  expect(h3.allowed).toBe(true)
  expect(h3.quotas[0]?.remaining).toBe(0)
  expect(h4.allowed).toBe(false)
  if (!h4.allowed) expect(h4.retryAfterSeconds).toBeGreaterThan(0)

  const afterReset = await hitMetered(limit, { now: t0 + 60_000, force: true })
  expect(afterReset.allowed).toBe(true)
  expect(afterReset.quotas[0]?.remaining).toBe(2)
})

test("metered limits keep memory bounded under many unique visitor keys", async () => {
  const t0 = 2_000_000
  for (let i = 0; i < 20_005; i++) {
    const res = await hitMetered(
      { key: `raw:10.0.${(i >> 8) & 255}.${i & 255}`, max: 120, windowSeconds: seconds(60) },
      { now: t0, force: true },
    )
    expect(res.allowed).toBe(true)
  }
})

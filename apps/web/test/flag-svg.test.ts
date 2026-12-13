import { describe, expect, test } from "bun:test"

import { flagSvgDataUri } from "@/lib/flag-svg"

describe("flagSvgDataUri", () => {
  test("reads 4:3 country SVGs as base64 data URIs and rejects invalid or traversal inputs", () => {
    const us = flagSvgDataUri("us")
    expect(us).not.toBeNull()
    if (!us) throw new Error("expected us flag")
    expect(us.startsWith("data:image/svg+xml;base64,")).toBe(true)
    const decoded = Buffer.from(us.slice("data:image/svg+xml;base64,".length), "base64").toString(
      "utf8",
    )
    expect(decoded).toContain("<svg")

    // Repeated lookups return the cached URI.
    expect(flagSvgDataUri("US")).toBe(us)

    // Invalid codes and path traversal attempts return null.
    expect(flagSvgDataUri("../package")).toBeNull()
    expect(flagSvgDataUri("us/../../etc/passwd")).toBeNull()
    expect(flagSvgDataUri("zz-nonexistent")).toBeNull()
    expect(flagSvgDataUri("")).toBeNull()
  })
})

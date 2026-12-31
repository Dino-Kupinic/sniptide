import { describe, expect, test } from "bun:test"

import { NextRequest } from "next/server"

import { GET as getRootGlama } from "@/app/.well-known/glama.json/route"
import { GET as getMcpGlama } from "@/app/api/mcp/.well-known/glama.json/route"
import { proxy } from "@/proxy"

const EXPECTED_CLAIM = {
  $schema: "https://glama.ai/mcp/schemas/connector.json",
  claim: "glama_claim_R_w8ilmJRXMpkA-ObOBoJSM1k7YdSrs0",
}

describe("Glama verification endpoints", () => {
  test("GET /.well-known/glama.json returns the public claim JSON without redirects", async () => {
    const response = getRootGlama()
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("application/json")
    expect(response.headers.get("location")).toBeNull()
    expect(await response.json()).toEqual(EXPECTED_CLAIM)
  })

  test("GET /api/mcp/.well-known/glama.json returns the public claim JSON without auth or redirects", async () => {
    const response = getMcpGlama()
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("application/json")
    expect(response.headers.get("location")).toBeNull()
    expect(await response.json()).toEqual(EXPECTED_CLAIM)
  })

  test("proxy passes /.well-known/glama.json through without redirecting or rewriting", () => {
    const response = proxy(new NextRequest("https://app.sniptide.com/.well-known/glama.json"))
    expect(response.status).toBe(200)
    expect(response.headers.get("location")).toBeNull()
    expect(response.headers.get("x-middleware-rewrite")).toBeNull()
  })
})

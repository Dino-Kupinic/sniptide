import { afterEach, describe, expect, test } from "bun:test"

import { isSameOrigin } from "@/lib/env/http"
import { hashPassword, verifyPassword } from "@/lib/pastes/passwords"
import { unlockToken, verifyUnlockToken } from "@/lib/pastes/unlock"
import { seal, unseal } from "@/lib/sealed"

const originalBetterAuthUrl = process.env.BETTER_AUTH_URL
const originalEnvSecretsKey = process.env.ENV_SECRETS_KEY

afterEach(() => {
  if (originalBetterAuthUrl === undefined) delete process.env.BETTER_AUTH_URL
  else process.env.BETTER_AUTH_URL = originalBetterAuthUrl
  if (originalEnvSecretsKey === undefined) delete process.env.ENV_SECRETS_KEY
  else process.env.ENV_SECRETS_KEY = originalEnvSecretsKey
})

describe("sealed values", () => {
  test("rejects truncated GCM auth tags and extra segments", () => {
    process.env.ENV_SECRETS_KEY = "test-secret-key-for-sealed-values-32bytes"
    const sealed = seal("secret-payload", "ctx", "test-purpose")
    expect(unseal(sealed, "ctx", "test-purpose")).toBe("secret-payload")

    const [version, iv, tag, data] = sealed.split(":")
    const shortTag = Buffer.from(tag!, "base64url").subarray(0, 4).toString("base64url")
    expect(() => unseal(`${version}:${iv}:${shortTag}:${data}`, "ctx", "test-purpose")).toThrow(
      "Unknown sealed value format.",
    )
    expect(() => unseal(`${sealed}:extra`, "ctx", "test-purpose")).toThrow(
      "Unknown sealed value format.",
    )
  })
})

describe("verifyPassword", () => {
  test("rejects malformed or non-hex stored hashes instead of failing open", async () => {
    const valid = await hashPassword("correct-horse")
    expect(await verifyPassword("correct-horse", valid)).toBe(true)
    expect(await verifyPassword("wrong", valid)).toBe(false)

    expect(await verifyPassword("anything", "salt:not-hex")).toBe(false)
    expect(await verifyPassword("anything", "salt:zzzz")).toBe(false)
    expect(await verifyPassword("anything", "salt:ab")).toBe(false)
    expect(await verifyPassword("anything", "salt:a:b")).toBe(false)
  })
})

describe("verifyUnlockToken", () => {
  test("matches valid unlock tokens and rejects mismatches", async () => {
    const expected = await unlockToken("@dino/notes", "salt:hash")
    expect(verifyUnlockToken(expected, expected)).toBe(true)
    expect(verifyUnlockToken(undefined, expected)).toBe(false)
    expect(verifyUnlockToken("short", expected)).toBe(false)
    expect(verifyUnlockToken(`${expected.slice(0, -1)}0`, expected)).toBe(expected.endsWith("0"))
  })
})

describe("isSameOrigin", () => {
  test("enforces exact scheme and origin when appUrl is configured", () => {
    process.env.BETTER_AUTH_URL = "https://app.sniptide.com"
    const httpsReq = new Request("https://app.sniptide.com/secrets/manage", {
      method: "POST",
      headers: {
        origin: "https://app.sniptide.com",
        host: "app.sniptide.com",
      },
    })
    const httpReq = new Request("https://app.sniptide.com/secrets/manage", {
      method: "POST",
      headers: {
        origin: "http://app.sniptide.com",
        host: "app.sniptide.com",
      },
    })
    expect(isSameOrigin(httpsReq)).toBe(true)
    expect(isSameOrigin(httpReq)).toBe(false)
  })

  test("enforces scheme match when appUrl is not configured", () => {
    delete process.env.BETTER_AUTH_URL
    const sameScheme = new Request("https://app.sniptide.com/secrets/manage", {
      method: "POST",
      headers: {
        origin: "https://app.sniptide.com",
        host: "app.sniptide.com",
      },
    })
    const wrongScheme = new Request("https://app.sniptide.com/secrets/manage", {
      method: "POST",
      headers: {
        origin: "http://app.sniptide.com",
        host: "app.sniptide.com",
      },
    })
    expect(isSameOrigin(sameScheme)).toBe(true)
    expect(isSameOrigin(wrongScheme)).toBe(false)
  })
})

import { expect, test } from "bun:test"

import { NextRequest } from "next/server"

import { proxy } from "@/proxy"

test("rejects multipart page posts without a Next-Action header", () => {
  const request = new NextRequest("https://app.sniptide.com/missing/page", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=declared" },
    body: "a body without the declared delimiter",
  })

  expect(proxy(request).status).toBe(400)
  expect(request.bodyUsed).toBe(false)
})

test("passes through multipart Server Actions and API requests", () => {
  const form = new FormData()
  form.set("value", "example")

  const action = new NextRequest("https://app.sniptide.com/new", {
    method: "POST",
    headers: { "next-action": "test-action" },
    body: form,
  })
  const api = new NextRequest("https://app.sniptide.com/api/auth/example", {
    method: "POST",
    body: form,
  })

  expect(proxy(action).headers.get("x-middleware-next")).toBe("1")
  expect(action.bodyUsed).toBe(false)
  expect(proxy(api).headers.get("x-middleware-next")).toBe("1")
})

test("rewrites anonymous GET /new to the lightweight guest editor and keeps signed-in requests on /new", () => {
  const guest = new NextRequest("https://app.sniptide.com/new")
  expect(proxy(guest).headers.get("x-middleware-rewrite")).toBe(
    "https://app.sniptide.com/_guest/new",
  )

  const signedIn = new NextRequest("https://app.sniptide.com/new", {
    headers: { cookie: "better-auth.session_token=abc" },
  })
  expect(proxy(signedIn).headers.get("x-middleware-next")).toBe("1")

  const direct = new NextRequest("https://app.sniptide.com/_guest/new")
  expect(proxy(direct).status).toBe(308)
})

test("rejects malformed Next-Router-State-Tree headers with 400", () => {
  const cases = [
    "%E0%A4%A",
    "not-json",
    encodeURIComponent(JSON.stringify({ not: "a tuple" })),
    encodeURIComponent(JSON.stringify(["", null])),
    encodeURIComponent(JSON.stringify([["slug", "abc", "invalid-param-type", null], {}])),
    encodeURIComponent(JSON.stringify(["", {}, null, "invalid-refresh"])),
    "a".repeat(40_001),
  ]

  for (const header of cases) {
    const request = new NextRequest("https://app.sniptide.com/new", {
      headers: { "next-router-state-tree": header },
    })
    expect(proxy(request).status).toBe(400)
  }
})

test("passes through valid Next-Router-State-Tree headers", () => {
  const tree = [
    "",
    {
      children: [["slug", "abc123", "d", null], { children: ["__PAGE__", {}, null, "refetch"] }],
    },
    null,
    null,
    1,
  ]
  const request = new NextRequest("https://app.sniptide.com/abc123", {
    headers: { "next-router-state-tree": encodeURIComponent(JSON.stringify(tree)) },
  })
  expect(proxy(request).headers.get("x-middleware-next")).toBe("1")
})

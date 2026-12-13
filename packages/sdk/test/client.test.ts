import { expect, test } from "bun:test"

import { parseRetryAfter, SDK_VERSION, SniptideClient, SniptideError } from "../src/index.js"

test("resource methods and flat aliases send the route contract and return its envelope", async () => {
  const calls: Array<{
    url: string
    method: string
    body: unknown
    key: string | null
    userAgent: string | null
  }> = []
  let result: unknown = {}
  let status = 200
  const fetcher: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers)
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      key: headers.get("idempotency-key"),
      userAgent: headers.get("user-agent"),
    })
    return new Response(JSON.stringify(result), { status })
  }
  const c = new SniptideClient({ token: "token", baseUrl: "https://example.com", fetch: fetcher })
  const capture = { title: "a", files: [{ name: "a", content: "b" }] }
  const variables = [{ name: "SECRET", value: "value" }]
  const batchOps = [
    { operation: "create_collection" as const, key: "k1", body: { name: "Imported" } },
    { operation: "create_paste" as const, key: "k2", body: capture },
  ]
  const cases: Array<
    [() => Promise<unknown>, string, string, unknown, unknown, string | null, number?]
  > = [
    [
      () => c.me(),
      "GET",
      "me",
      undefined,
      { user: { id: "1", name: "n", username: null }, scopes: ["read"] },
      null,
    ],
    [
      () => c.usage(),
      "GET",
      "usage",
      undefined,
      {
        storageBytes: 0,
        pasteCount: 0,
        fileCount: 0,
        collectionCount: 0,
        reconciledAt: "now",
        apiRequests: [],
      },
      null,
    ],
    [
      () => c.batch(batchOps),
      "POST",
      "batch",
      { operations: batchOps },
      {
        results: [
          { index: 0, key: "k1", status: 201, body: { collection: { slug: "imported" } } },
          {
            index: 1,
            key: "k2",
            status: 429,
            body: { ok: false, code: "too_many_requests" },
            retryAfterSeconds: 60,
          },
        ],
      },
      null,
      207,
    ],
    [
      () => c.pastes.list({ limit: 1 }),
      "GET",
      "pastes?limit=1",
      undefined,
      { pastes: [], nextCursor: null },
      null,
    ],
    [
      () => c.listPastes({ limit: 1 }),
      "GET",
      "pastes?limit=1",
      undefined,
      { pastes: [], nextCursor: null },
      null,
    ],
    [() => c.pastes.get("a/b"), "GET", "pastes/a%2Fb", undefined, { paste: { id: "1" } }, null],
    [() => c.readPaste("a/b"), "GET", "pastes/a%2Fb", undefined, { paste: { id: "1" } }, null],
    [
      () => c.pastes.create(capture, { idempotencyKey: "key" }),
      "POST",
      "pastes",
      capture,
      { paste: { id: "1" } },
      "key",
    ],
    [() => c.createPaste(capture, "key"), "POST", "pastes", capture, { paste: { id: "1" } }, "key"],
    [() => c.pastes.update("a", capture), "PUT", "pastes/a", capture, { paste: { id: "1" } }, null],
    [() => c.updatePaste("a", capture), "PUT", "pastes/a", capture, { paste: { id: "1" } }, null],
    [
      () => c.pastes.updateSettings("a", { visibility: "private" }),
      "PATCH",
      "pastes/a",
      { visibility: "private" },
      { paste: { id: "1" }, settings: { visibility: "private" } },
      null,
    ],
    [
      () => c.updateSettings("a", { visibility: "private" }),
      "PATCH",
      "pastes/a",
      { visibility: "private" },
      { paste: { id: "1" }, settings: { visibility: "private" } },
      null,
    ],
    [
      () => c.pastes.trash("a"),
      "DELETE",
      "pastes/a",
      undefined,
      { trashed: { id: "1", slug: "a" } },
      null,
    ],
    [
      () => c.trashPaste("a"),
      "DELETE",
      "pastes/a",
      undefined,
      { trashed: { id: "1", slug: "a" } },
      null,
    ],
    [() => c.collections.list(), "GET", "collections", undefined, { collections: [] }, null],
    [() => c.listCollections(), "GET", "collections", undefined, { collections: [] }, null],
    [
      () => c.collections.create("a", { idempotencyKey: "key" }),
      "POST",
      "collections",
      { name: "a" },
      { collection: { slug: "a", name: "a", pasteCount: 0 } },
      "key",
    ],
    [
      () => c.createCollection("a", "key"),
      "POST",
      "collections",
      { name: "a" },
      { collection: { slug: "a", name: "a", pasteCount: 0 } },
      "key",
    ],
    [
      () => c.collections.pastes("a", { cursor: "next +" }),
      "GET",
      "collections/a/pastes?cursor=next+%2B",
      undefined,
      { pastes: [], nextCursor: null },
      null,
    ],
    [
      () => c.collectionPastes("a", "next +"),
      "GET",
      "collections/a/pastes?cursor=next+%2B",
      undefined,
      { pastes: [], nextCursor: null },
      null,
    ],
    [
      () => c.env.list(),
      "GET",
      "env",
      undefined,
      { groups: [{ slug: "a", variables: 1, createdAt: "now", updatedAt: "now" }] },
      null,
    ],
    [
      () => c.listEnvGroups(),
      "GET",
      "env",
      undefined,
      { groups: [{ slug: "a", variables: 1, createdAt: "now", updatedAt: "now" }] },
      null,
    ],
    [
      () => c.env.get("a"),
      "GET",
      "env/a",
      undefined,
      { group: { slug: "a", updatedAt: "now", revision: 1, variables } },
      null,
    ],
    [
      () => c.readEnvGroup("a"),
      "GET",
      "env/a",
      undefined,
      { group: { slug: "a", updatedAt: "now", revision: 1, variables } },
      null,
    ],
    [
      () => c.env.write("a", variables, { revision: 1 }),
      "PUT",
      "env/a",
      { variables, revision: 1 },
      { group: { slug: "a", updatedAt: "now", revision: 2, variables } },
      null,
    ],
    [
      () => c.writeEnvGroup("a", variables),
      "PUT",
      "env/a",
      { variables },
      { group: { slug: "a", updatedAt: "now", revision: 2, variables } },
      null,
    ],
    [() => c.env.delete("a"), "DELETE", "env/a", undefined, { ok: true }, null],
    [() => c.deleteEnvGroup("a"), "DELETE", "env/a", undefined, { ok: true }, null],
  ]
  for (const [call, method, path, body, response, key, responseStatus] of cases) {
    result = response
    status = responseStatus ?? 200
    expect(await call()).toEqual(response)
    expect(calls.at(-1)).toEqual({
      url: `https://example.com/api/v1/${path}`,
      method,
      body,
      key,
      userAgent: `@sniptide/sdk/${SDK_VERSION}`,
    })
  }
})

test("iterators walk paginated pastes and collections and stop on repeated cursors", async () => {
  const urls: string[] = []
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    urls.push(url)
    if (url.includes("/collections/ui/pastes")) {
      if (!url.includes("cursor=")) {
        return new Response(JSON.stringify({ pastes: [{ id: "c1" }], nextCursor: "p2" }))
      }
      return new Response(JSON.stringify({ pastes: [{ id: "c2" }], nextCursor: "p2" }))
    }
    if (!url.includes("cursor=")) {
      return new Response(JSON.stringify({ pastes: [{ id: "1" }, { id: "2" }], nextCursor: "n2" }))
    }
    return new Response(JSON.stringify({ pastes: [{ id: "3" }], nextCursor: null }))
  }
  const client = new SniptideClient({ token: "t", baseUrl: "https://example.com", fetch: fetcher })

  const pasteIds: string[] = []
  for await (const paste of client.pastes.iterate({ q: "retry", limit: 2 })) {
    pasteIds.push(paste.id)
  }
  expect(pasteIds).toEqual(["1", "2", "3"])

  const collectionIds: string[] = []
  for await (const paste of client.collections.iteratePastes("ui")) {
    collectionIds.push(paste.id)
  }
  expect(collectionIds).toEqual(["c1", "c2"])
  expect(urls).toEqual([
    "https://example.com/api/v1/pastes?q=retry&limit=2",
    "https://example.com/api/v1/pastes?q=retry&limit=2&cursor=n2",
    "https://example.com/api/v1/collections/ui/pastes",
    "https://example.com/api/v1/collections/ui/pastes?cursor=p2",
  ])
})

test("constructor supports positional overload, custom userAgent, and validates inputs", async () => {
  const fetcher: typeof fetch = async (_input, init) => {
    const ua = new Headers(init?.headers).get("user-agent")
    return new Response(JSON.stringify({ ua }))
  }
  const legacy = new SniptideClient("t", "https://example.com", fetcher, 100)
  expect(await legacy.me()).toEqual({ ua: `@sniptide/sdk/${SDK_VERSION}` } as never)

  const custom = new SniptideClient({
    token: "t",
    baseUrl: "https://example.com",
    fetch: fetcher,
    userAgent: "my-tool/1.0",
  })
  expect(await custom.me()).toEqual({ ua: "my-tool/1.0" } as never)

  expect(() => new SniptideClient("t", "https://example.com", fetcher, 0)).toThrow(TypeError)
  expect(() => new SniptideClient({ token: "t", timeoutMs: 0 })).toThrow(TypeError)
  expect(() => new SniptideClient({ token: "t", timeoutMs: Number.POSITIVE_INFINITY })).toThrow(
    TypeError,
  )
  expect(() => new SniptideClient({ token: "t", userAgent: "bad\nagent" })).toThrow(TypeError)
  expect(() => new SniptideClient("t", "http://example.com")).toThrow(TypeError)
  expect(() => new SniptideClient("bad\rtoken")).toThrow(TypeError)
})

test("response size limit is configurable and validated", async () => {
  const fetcher: typeof fetch = async () => new Response(JSON.stringify({ value: "123456789" }))
  await expect(
    new SniptideClient("t", "https://example.com", fetcher, 5).me(),
  ).rejects.toMatchObject({ code: "invalid_response" })
  expect(await new SniptideClient("t", "https://example.com", fetcher, 100).me()).toEqual({
    value: "123456789",
  } as never)
})

test("rejects redirects, parses API errors with resolution and retryAfterSeconds, and validates input", async () => {
  const fetcher: typeof fetch = async (url) => {
    if (String(url).endsWith("redirect")) return new Response(null, { status: 302 })
    if (String(url).endsWith("error"))
      return new Response(
        JSON.stringify({
          message: "Slow down",
          code: "too_many_requests",
          resolution: "Wait for the Retry-After interval before trying again.",
        }),
        {
          status: 429,
          headers: { "retry-after": "12" },
        },
      )
    return new Response("[")
  }
  const client = new SniptideClient("token", "https://example.com", fetcher)
  await expect(client.pastes.get("redirect")).rejects.toMatchObject({
    code: "redirect",
    status: 302,
  })
  await expect(client.pastes.get("error")).rejects.toMatchObject({
    code: "too_many_requests",
    status: 429,
    retryAfter: "12",
    retryAfterSeconds: 12,
    resolution: "Wait for the Retry-After interval before trying again.",
  })
  await expect(client.pastes.get("malformed")).rejects.toMatchObject({ code: "invalid_response" })
  expect(() => client.pastes.get("..")).toThrow(TypeError)
  await expect(
    client.pastes.create({ title: "a", files: [] }, { idempotencyKey: "bad\nkey" }),
  ).rejects.toThrow(TypeError)
})

test("distinguishes timeout, caller abort, and network errors with cause", async () => {
  const slowFetch: typeof fetch = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        reject(new DOMException("Aborted", "AbortError"))
      })
    })

  const timeoutClient = new SniptideClient({
    token: "t",
    baseUrl: "https://example.com",
    fetch: slowFetch,
    timeoutMs: 15,
  })
  await expect(timeoutClient.me()).rejects.toMatchObject({ code: "timeout" })

  const abortController = new AbortController()
  const abortClient = new SniptideClient({
    token: "t",
    baseUrl: "https://example.com",
    fetch: slowFetch,
  })
  setTimeout(() => abortController.abort(new Error("user cancelled")), 10)
  await expect(abortClient.me({ signal: abortController.signal })).rejects.toMatchObject({
    code: "aborted",
  })

  const alreadyAborted = new AbortController()
  alreadyAborted.abort()
  await expect(abortClient.me({ signal: alreadyAborted.signal })).rejects.toMatchObject({
    code: "aborted",
  })

  const rootCause = new Error("ECONNREFUSED")
  const failingClient = new SniptideClient({
    token: "t",
    baseUrl: "https://example.com",
    fetch: async () => {
      throw rootCause
    },
  })
  try {
    await failingClient.me()
    throw new Error("expected failure")
  } catch (error) {
    expect(error).toBeInstanceOf(SniptideError)
    expect((error as SniptideError).code).toBe("network_error")
    expect((error as SniptideError).cause).toBe(rootCause)
  }
})

test("parseRetryAfter parses integer seconds and HTTP-date values", () => {
  expect(parseRetryAfter("42")).toBe(42)
  expect(parseRetryAfter("0")).toBe(0)
  expect(parseRetryAfter(null)).toBeNull()
  expect(parseRetryAfter("not-a-date")).toBeNull()
  const future = new Date(Date.now() + 5_000).toUTCString()
  const parsed = parseRetryAfter(future)
  expect(parsed).not.toBeNull()
  expect(parsed as number).toBeGreaterThanOrEqual(3)
  expect(parsed as number).toBeLessThanOrEqual(6)
})

test("sends authorization and retains a base URL prefix", async () => {
  const fetcher: typeof fetch = async (input, init) => {
    expect(String(input)).toBe(
      "https://example.com/prefix/api/v1/pastes?tag=a&tag=b&cursor=next+%2B",
    )
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer token")
    return new Response(JSON.stringify({ pastes: [], nextCursor: null }))
  }
  await new SniptideClient("token", "https://example.com/prefix", fetcher).listPastes({
    tag: ["a", "b"],
    cursor: "next +",
  })
})

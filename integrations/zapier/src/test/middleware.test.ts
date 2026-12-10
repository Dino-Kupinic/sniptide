import nock from "nock"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import zapier from "zapier-platform-core"

import { BASE_URL } from "../constants.js"
import App from "../index.js"
import { handleHttpErrors } from "../middleware.js"

const appTester = zapier.createAppTester(App)

describe("error handling middleware", () => {
  beforeEach(() => {
    nock.disableNetConnect()
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  it("maps 401 to ExpiredAuthError in handleHttpErrors", () => {
    const fakeZ = {
      errors: {
        ExpiredAuthError: class ExpiredAuthError extends Error {
          constructor(message: string) {
            super(message)
            this.name = "ExpiredAuthError"
          }
        },
        Error: class ZapError extends Error {},
        ThrottledError: class ThrottledError extends Error {},
      },
    }

    const fakeResponse = {
      status: 401,
      json: { ok: false, code: "unauthorized", message: "Invalid token" },
      content: "",
      getHeader: () => undefined,
      request: {},
    }

    expect(() => handleHttpErrors(fakeResponse as never, fakeZ as never, {} as never)).toThrow(
      "Reconnect your Sniptide account.",
    )
  })

  it("maps 403 to friendly write-permission error", async () => {
    nock(BASE_URL).get("/api/v1/me").reply(403, {
      ok: false,
      error: "Forbidden",
      code: "forbidden",
      message: "Token lacks write scope",
    })

    await expect(
      appTester(App.authentication?.test, {
        authData: { access_token: "tok" },
      }),
    ).rejects.toThrow(
      "This Sniptide connection doesn't have permission to write. Reconnect and allow write access.",
    )
  })

  it("maps 400 to Sniptide message", async () => {
    nock(BASE_URL).post("/api/v1/pastes").reply(400, {
      ok: false,
      error: "Bad Request",
      code: "bad_request",
      message: "Title must be between 1 and 120 characters.",
    })

    await expect(
      appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { title: "x", content: "hello" },
      }),
    ).rejects.toThrow("Title must be between 1 and 120 characters.")
  })

  it("maps 404 on action to Sniptide message", async () => {
    nock(BASE_URL).get("/api/v1/pastes/missing").reply(404, {
      ok: false,
      error: "Not Found",
      code: "not_found",
      message: "No paste with that id.",
    })

    await expect(
      appTester(App.creates.update_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { paste_id: "missing", title: "Updated" },
      }),
    ).rejects.toThrow("No paste with that id.")
  })

  it("maps 409 to Sniptide message", async () => {
    nock(BASE_URL).post("/api/v1/pastes").reply(409, {
      ok: false,
      error: "Conflict",
      code: "conflict",
      message: "Idempotency key already used with a different payload.",
    })

    await expect(
      appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { title: "Hello", content: "world" },
      }),
    ).rejects.toThrow("Idempotency key already used with a different payload.")
  })

  it("maps 413 to friendly size/storage message", async () => {
    nock(BASE_URL).post("/api/v1/pastes").reply(413, {
      ok: false,
      error: "Payload Too Large",
      code: "payload_too_large",
      message: "Body too large",
    })

    await expect(
      appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { title: "Big", content: "x" },
      }),
    ).rejects.toThrow("The paste is too large or your storage is full.")
  })

  it("maps 422 to Sniptide message", async () => {
    nock(BASE_URL).post("/api/v1/pastes").reply(422, {
      ok: false,
      error: "Unprocessable Entity",
      code: "unprocessable_entity",
      message: "Too many tags.",
    })

    await expect(
      appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { title: "Tags", content: "x" },
      }),
    ).rejects.toThrow("Too many tags.")
  })

  it("maps 429 to ThrottledError using Retry-After header", async () => {
    class MockThrottledError extends Error {
      retryAfter?: number
      constructor(message: string, retryAfter?: number) {
        super(message)
        this.name = "ThrottledError"
        this.retryAfter = retryAfter
      }
    }

    const fakeZ = {
      errors: {
        ExpiredAuthError: Error,
        Error,
        ThrottledError: MockThrottledError,
      },
    }

    const fakeResponse = {
      status: 429,
      json: {
        ok: false,
        code: "too_many_requests",
        message: "Rate limit exceeded. Try again later.",
      },
      content: "",
      getHeader: (name: string) => (name.toLowerCase() === "retry-after" ? "45" : undefined),
      request: {},
    }

    let caught: unknown
    try {
      await handleHttpErrors(fakeResponse as never, fakeZ as never, {} as never)
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(MockThrottledError)
    expect((caught as MockThrottledError).message).toBe("Rate limit exceeded. Try again later.")
    expect((caught as MockThrottledError).retryAfter).toBe(45)
  })

  it("maps 5xx to server error with Sniptide message", async () => {
    nock(BASE_URL).get("/api/v1/me").reply(500, {
      ok: false,
      error: "Internal Server Error",
      code: "internal_error",
      message: "Unexpected server failure.",
    })

    await expect(
      appTester(App.authentication?.test, {
        authData: { access_token: "tok" },
      }),
    ).rejects.toThrow("Unexpected server failure.")
  })
})

import nock from "nock"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import zapier from "zapier-platform-core"

import { BASE_URL } from "../constants.js"
import App from "../index.js"

const appTester = zapier.createAppTester(App)

describe("authentication", () => {
  beforeEach(() => {
    process.env.CLIENT_ID = "sntc_test_client_id"
    nock.disableNetConnect()
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  it("configures PKCE and autoRefresh", () => {
    expect(App.authentication?.type).toBe("oauth2")
    expect(App.authentication?.oauth2Config?.enablePkce).toBe(true)
    expect(App.authentication?.oauth2Config?.autoRefresh).toBe(true)
    expect(App.authentication?.oauth2Config?.scope).toBe("read write")
  })

  it("generates an authorize URL without client_secret", async () => {
    const bundle = {
      inputData: {
        state: "state-123",
        redirect_uri: "https://zapier.com/dashboard/auth/oauth/return/App123/",
      },
      environment: {
        CLIENT_ID: "sntc_test_client_id",
      },
    }

    const authorizeUrl = await appTester(App.authentication?.oauth2Config?.authorizeUrl, bundle)

    const parsed = new URL(authorizeUrl)
    expect(parsed.origin + parsed.pathname).toBe(`${BASE_URL}/oauth/authorize`)
    expect(parsed.searchParams.get("response_type")).toBe("code")
    expect(parsed.searchParams.get("client_id")).toBe("sntc_test_client_id")
    expect(parsed.searchParams.get("redirect_uri")).toBe(
      "https://zapier.com/dashboard/auth/oauth/return/App123/",
    )
    expect(parsed.searchParams.get("state")).toBe("state-123")
    expect(parsed.searchParams.get("scope")).toBe("read write")
    expect(parsed.searchParams.has("client_secret")).toBe(false)
  })

  it("exchanges authorization code with PKCE verifier and no client_secret", async () => {
    let capturedBody = ""

    const scope = nock(BASE_URL)
      .post("/api/oauth/token", (body) => {
        capturedBody = typeof body === "string" ? body : new URLSearchParams(body).toString()
        return true
      })
      .matchHeader("content-type", /application\/x-www-form-urlencoded/i)
      .reply(200, {
        access_token: "snt_access_1",
        refresh_token: "snt_refresh_1",
        token_type: "Bearer",
        expires_in: 3600,
      })

    const result = await appTester(App.authentication?.oauth2Config?.getAccessToken, {
      inputData: {
        code: "auth_code_xyz",
        redirect_uri: "https://zapier.com/dashboard/auth/oauth/return/App123/",
        code_verifier: "pkce_verifier_abc",
      },
      environment: {
        CLIENT_ID: "sntc_test_client_id",
      },
    })

    expect(scope.isDone()).toBe(true)
    const params = new URLSearchParams(capturedBody)
    expect(params.get("grant_type")).toBe("authorization_code")
    expect(params.get("code")).toBe("auth_code_xyz")
    expect(params.get("client_id")).toBe("sntc_test_client_id")
    expect(params.get("redirect_uri")).toBe(
      "https://zapier.com/dashboard/auth/oauth/return/App123/",
    )
    expect(params.get("code_verifier")).toBe("pkce_verifier_abc")
    expect(params.has("client_secret")).toBe(false)

    expect(result).toEqual({
      access_token: "snt_access_1",
      refresh_token: "snt_refresh_1",
    })
  })

  it("refreshes access token without client_secret and returns rotated refresh_token", async () => {
    let capturedBody = ""

    const scope = nock(BASE_URL)
      .post("/api/oauth/token", (body) => {
        capturedBody = typeof body === "string" ? body : new URLSearchParams(body).toString()
        return true
      })
      .matchHeader("content-type", /application\/x-www-form-urlencoded/i)
      .reply(200, {
        access_token: "snt_access_2",
        refresh_token: "snt_refresh_2_rotated",
        token_type: "Bearer",
        expires_in: 3600,
      })

    const result = await appTester(App.authentication?.oauth2Config?.refreshAccessToken, {
      authData: {
        access_token: "snt_access_1",
        refresh_token: "snt_refresh_1",
      },
      environment: {
        CLIENT_ID: "sntc_test_client_id",
      },
    })

    expect(scope.isDone()).toBe(true)
    const params = new URLSearchParams(capturedBody)
    expect(params.get("grant_type")).toBe("refresh_token")
    expect(params.get("refresh_token")).toBe("snt_refresh_1")
    expect(params.get("client_id")).toBe("sntc_test_client_id")
    expect(params.has("client_secret")).toBe(false)

    expect(result).toEqual({
      access_token: "snt_access_2",
      refresh_token: "snt_refresh_2_rotated",
    })
  })

  it("tests auth via GET /api/v1/me with bearer token", async () => {
    const scope = nock(BASE_URL)
      .get("/api/v1/me")
      .matchHeader("authorization", "Bearer snt_access_1")
      .matchHeader("accept", "application/json")
      .reply(200, {
        user: {
          id: "usr_1",
          name: "Dino",
          username: "dino",
        },
        scopes: ["read", "write"],
      })

    const result = await appTester(App.authentication?.test, {
      authData: {
        access_token: "snt_access_1",
      },
    })

    expect(scope.isDone()).toBe(true)
    expect(result).toEqual({
      user: {
        id: "usr_1",
        name: "Dino",
        username: "dino",
      },
      scopes: ["read", "write"],
    })
  })

  it("computes connectionLabel from user.name with fallback to user.username", async () => {
    const labelWithName = await appTester(App.authentication?.connectionLabel, {
      inputData: {
        user: { id: "usr_1", name: "Dino", username: "dino" },
        scopes: ["read", "write"],
      },
    })
    expect(labelWithName).toBe("Dino")

    const labelWithUsername = await appTester(App.authentication?.connectionLabel, {
      inputData: {
        user: { id: "usr_1", name: "", username: "dino" },
        scopes: ["read", "write"],
      },
    })
    expect(labelWithUsername).toBe("dino")
  })
})

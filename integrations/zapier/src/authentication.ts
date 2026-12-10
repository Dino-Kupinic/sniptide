import type { Authentication, Bundle, ZObject } from "zapier-platform-core"

import { BASE_URL, type MeResponse } from "./constants.js"

interface OAuthTokenResponse {
  access_token: string
  refresh_token?: string
  token_type?: string
  expires_in?: number
  scope?: string
}

const getAccessToken = async (z: ZObject, bundle: Bundle) => {
  const response = await z.request({
    url: `${BASE_URL}/api/oauth/token`,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
    },
    body: {
      grant_type: "authorization_code",
      code: bundle.inputData.code,
      client_id: process.env.CLIENT_ID,
      redirect_uri: bundle.inputData.redirect_uri,
      code_verifier: bundle.inputData.code_verifier,
    },
  })

  const data = response.data as OAuthTokenResponse
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  }
}

const refreshAccessToken = async (z: ZObject, bundle: Bundle) => {
  const response = await z.request({
    url: `${BASE_URL}/api/oauth/token`,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
    },
    body: {
      grant_type: "refresh_token",
      refresh_token: bundle.authData.refresh_token,
      client_id: process.env.CLIENT_ID,
    },
  })

  // Sniptide rotates the refresh token on every refresh; return both so Zapier stores the new one.
  const data = response.data as OAuthTokenResponse
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  }
}

const test = async (z: ZObject, _bundle: Bundle): Promise<MeResponse> => {
  const response = await z.request({
    url: `${BASE_URL}/api/v1/me`,
    method: "GET",
  })

  return response.data as MeResponse
}

const getConnectionLabel = async (_z: ZObject, bundle: Bundle): Promise<string> => {
  const data = bundle.inputData as Partial<MeResponse>
  const name = data.user?.name?.trim()
  if (name) {
    return name
  }
  const username = data.user?.username?.trim()
  if (username) {
    return username
  }
  return "Sniptide"
}

export default {
  type: "oauth2",
  oauth2Config: {
    authorizeUrl: {
      url: `${BASE_URL}/oauth/authorize`,
      params: {
        response_type: "code",
        client_id: "{{process.env.CLIENT_ID}}",
        redirect_uri: "{{bundle.inputData.redirect_uri}}",
        state: "{{bundle.inputData.state}}",
        scope: "read write",
      },
    },
    getAccessToken,
    refreshAccessToken,
    scope: "read write",
    enablePkce: true,
    autoRefresh: true,
  },
  fields: [],
  test,
  connectionLabel: getConnectionLabel,
} satisfies Authentication

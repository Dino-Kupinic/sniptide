import "server-only"

import { ZodError } from "zod"

import { clientAddress } from "@/lib/client-ip"
import { activitySurface } from "@/lib/instance-activity"
import { bearerChallenge } from "@/lib/oauth/metadata"
import type { PasteOrigin } from "@/lib/pastes/mutations"
import { hit, type Limit, quotaHeaders, requestQuotas } from "@/lib/rate-limit"
import { isAdmissionError } from "@/lib/request-admission"
import { BodyTooLargeError, readBody } from "@/lib/request-body"
import { seconds } from "@/lib/time"

import { failure } from "./errors"
import type { Scope } from "./scopes"
import { admitToken, type TokenOwner, tokenRequestLimit } from "./tokens"

export { failure } from "./errors"

// Shared plumbing for the token API under /api/v1: bearer authentication, scope checks, rate
// limits and JSON responses. Errors use the same `{ ok: false, error }` shape as the rest of the
// public API, and nothing a client sent is echoed back in them.

const headers = { "cache-control": "private, no-store" }

export const apiLimits = {
  request: tokenRequestLimit,
  // Requests without a valid token, per address, so nobody can guess tokens at full speed. An
  // agent that forgot its token still learns the quota from the RateLimit headers on the 401.
  unauthenticated: (address: string): Limit => ({
    policy: "api-unauthenticated",
    key: `api:unauthenticated:${address}`,
    max: 60,
    windowSeconds: seconds(600),
  }),
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message)
  }
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers })
}

// Reads a JSON body of at most `maxBytes`, or throws a 400/413.
export async function readJson(request: Request, maxBytes: number): Promise<unknown> {
  try {
    return JSON.parse(new TextDecoder().decode(await readBody(request, maxBytes)))
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw new ApiError(413, error.message)
    throw new ApiError(400, "The request body isn't valid JSON.")
  }
}

function clientSurface(request: Request): "cli" | "mcp" | "api" {
  const client = request.headers.get("x-sniptide-client")
  if (client === "cli" || client === "mcp") return client
  return "api"
}

export function requestOrigin(request: Request, owner: TokenOwner): PasteOrigin {
  return { via: clientSurface(request), agent: owner.agent ?? null }
}

async function unauthenticatedResponse(request: Request) {
  const address = clientAddress(request.headers)
  const limit = address === "unknown" ? null : await hit([apiLimits.unauthenticated(address)])
  if (limit && !limit.allowed) {
    return failure(429, "Too many requests without a valid token.", limit.retryAfterSeconds)
  }
  const response = failure(401, "The API token is missing, invalid, expired or revoked.")
  response.headers.set(
    "www-authenticate",
    bearerChallenge(
      request.url,
      request.headers.has("authorization") ? { code: "invalid_token" } : undefined,
    ),
  )
  return response
}

function tokenErrorResponse(error: unknown) {
  if (isAdmissionError(error) || error instanceof ApiError) {
    return failure(error.status, error.message, error.retryAfterSeconds)
  }
  if (error instanceof ZodError) {
    return failure(400, error.issues[0]?.message ?? "The request isn't valid.")
  }
  console.error(JSON.stringify({ event: "token_api_error" }))
  return failure(500, "An unexpected error occurred.")
}

export async function withToken(
  request: Request,
  scope: Scope,
  handler: (owner: TokenOwner) => Promise<Response>,
): Promise<Response> {
  return requestQuotas.run(new Map(), async () => {
    const response = await execute()
    for (const [name, value] of Object.entries(
      quotaHeaders(requestQuotas.getStore()?.values() ?? []),
    )) {
      if (value) response.headers.set(name, value)
    }
    return response
  })

  async function execute() {
    try {
      const admitted = await admitToken(request)
      if (!admitted) return await unauthenticatedResponse(request)
      const { owner, quota: limit } = admitted
      if (!limit.allowed) {
        return failure(429, "Too many requests. Slow down.", limit.retryAfterSeconds)
      }
      if (!owner.scopes.includes(scope)) {
        const response = failure(403, `This token doesn't have the ${scope} scope.`)
        response.headers.set(
          "www-authenticate",
          bearerChallenge(request.url, { code: "insufficient_scope", scope }),
        )
        return response
      }
      const surface = new URL(request.url).pathname === "/api/mcp" ? "mcp" : clientSurface(request)
      return await activitySurface.run(surface, () => handler(owner))
    } catch (error) {
      return tokenErrorResponse(error)
    }
  }
}

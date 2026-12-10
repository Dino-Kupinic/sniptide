import type {
  AfterResponseMiddleware,
  BeforeRequestMiddleware,
  Bundle,
  HttpRequestOptionsWithUrl,
  HttpResponse,
  ZObject,
} from "zapier-platform-core"

import type { SniptideErrorBody } from "./constants.js"

const parseRetryAfterSeconds = (headerValue: string | undefined): number | undefined => {
  if (!headerValue) {
    return undefined
  }
  const numeric = Number(headerValue)
  if (Number.isFinite(numeric) && numeric >= 0) {
    return Math.ceil(numeric)
  }
  const parsedDate = Date.parse(headerValue)
  if (!Number.isNaN(parsedDate)) {
    const diffSeconds = Math.ceil((parsedDate - Date.now()) / 1000)
    return diffSeconds > 0 ? diffSeconds : 1
  }
  return undefined
}

const getErrorMessage = (response: HttpResponse): string => {
  const body = (response.json ?? {}) as SniptideErrorBody
  if (typeof body.message === "string" && body.message.trim().length > 0) {
    return body.message.trim()
  }
  if (typeof body.error === "string" && body.error.trim().length > 0) {
    return body.error.trim()
  }
  if (typeof response.content === "string" && response.content.trim().length > 0) {
    return response.content.trim()
  }
  return `Sniptide API request failed with status ${response.status}.`
}

const includeBearerToken: BeforeRequestMiddleware = (
  request: HttpRequestOptionsWithUrl,
  _z: ZObject,
  bundle: Bundle,
) => {
  const headers = { ...(request.headers ?? {}) }
  if (!headers.Accept && !headers.accept) {
    headers.Accept = "application/json"
  }

  const isTokenEndpoint =
    typeof request.url === "string" && request.url.includes("/api/oauth/token")
  if (
    !isTokenEndpoint &&
    typeof bundle.authData?.access_token === "string" &&
    bundle.authData.access_token.length > 0
  ) {
    headers.Authorization = `Bearer ${bundle.authData.access_token}`
  }

  return {
    ...request,
    headers,
  }
}

export const handleHttpErrors: AfterResponseMiddleware = (
  response: HttpResponse,
  z: ZObject,
  _bundle: Bundle,
) => {
  if (response.status < 400) {
    return response
  }

  const skipThrow = Boolean(response.request?.skipThrowForStatus)
  if (
    skipThrow &&
    (response.status === 404 || response.status === 409 || response.status === 422)
  ) {
    return response
  }

  const message = getErrorMessage(response)

  switch (response.status) {
    case 401:
      throw new z.errors.ExpiredAuthError("Reconnect your Sniptide account.")
    case 403:
      throw new z.errors.Error(
        "This Sniptide connection doesn't have permission to write. Reconnect and allow write access.",
        "Forbidden",
        403,
      )
    case 404:
      throw new z.errors.Error(message, "NotFound", 404)
    case 400:
      throw new z.errors.Error(message, "BadRequest", 400)
    case 409:
      throw new z.errors.Error(message, "Conflict", 409)
    case 413:
      throw new z.errors.Error(
        "The paste is too large or your storage is full.",
        "PayloadTooLarge",
        413,
      )
    case 422:
      throw new z.errors.Error(message, "UnprocessableEntity", 422)
    case 429: {
      const retryAfter = parseRetryAfterSeconds(response.getHeader("retry-after"))
      throw new z.errors.ThrottledError(message, retryAfter)
    }
    default:
      if (response.status >= 500) {
        throw new z.errors.Error(message, "ServerError", response.status)
      }
      throw new z.errors.Error(message, "HttpError", response.status)
  }
}

export const befores: BeforeRequestMiddleware[] = [includeBearerToken]
export const afters: AfterResponseMiddleware[] = [handleHttpErrors]

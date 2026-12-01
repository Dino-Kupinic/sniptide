import { SniptideError } from "./errors.js"
import type { RequestOptions } from "./types.js"

export const DEFAULT_BASE_URL = "https://app.sniptide.com"
export const DEFAULT_TIMEOUT_MS = 30_000
export const MAX_RESPONSE_BYTES = 64 * 1024 * 1024
export const SDK_VERSION = "0.1.3"
export const DEFAULT_USER_AGENT = `@sniptide/sdk/${SDK_VERSION}`

const HEADER_CONTROL_CHARS = /[\r\n]/

export function validateBaseUrl(value: string): string {
  const url = new URL(value)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) {
    throw new TypeError(
      "Base URL must use HTTPS (or HTTP on loopback) and have no credentials, query or fragment.",
    )
  }
  return url.href.replace(/\/+$/, "")
}

export function validateTimeoutMs(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new TypeError("timeoutMs must be a positive finite number.")
  }
  return value
}

export function validateHeaderValue(value: string, label: string): string {
  if (HEADER_CONTROL_CHARS.test(value)) {
    throw new TypeError(`${label} must not contain CR or LF characters.`)
  }
  return value
}

export function encodeSegment(value: string): string {
  if (!value || value === "." || value === "..") {
    throw new TypeError("Invalid identifier.")
  }
  return encodeURIComponent(value)
}

export interface TransportConfig {
  token: string
  baseUrl: string
  timeoutMs: number
  fetcher: typeof fetch
  maxResponseBytes: number
  userAgent: string
}

export class Transport {
  constructor(private readonly config: TransportConfig) {}

  async request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    options?: RequestOptions,
  ): Promise<T> {
    const timeoutMs =
      options?.timeoutMs === undefined
        ? this.config.timeoutMs
        : validateTimeoutMs(options.timeoutMs)
    const idempotencyKey =
      options?.idempotencyKey === undefined
        ? undefined
        : validateHeaderValue(options.idempotencyKey, "idempotencyKey")

    if (options?.signal?.aborted) {
      throw new SniptideError("Request aborted.", undefined, "aborted", null, {
        cause: options.signal.reason,
      })
    }

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    const onAbort = () => controller.abort(options?.signal?.reason)
    options?.signal?.addEventListener("abort", onAbort, { once: true })

    let response: Response
    try {
      response = await this.config.fetcher(`${this.config.baseUrl}/api/v1/${path}`, {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          authorization: `Bearer ${this.config.token}`,
          accept: "application/json",
          "user-agent": this.config.userAgent,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(idempotencyKey === undefined ? {} : { "idempotency-key": idempotencyKey }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch (error) {
      clearTimeout(timer)
      options?.signal?.removeEventListener("abort", onAbort)
      if (timedOut) {
        throw new SniptideError("Request timed out.", undefined, "timeout", null, { cause: error })
      }
      if (options?.signal?.aborted) {
        throw new SniptideError("Request aborted.", undefined, "aborted", null, {
          cause: options.signal.reason ?? error,
        })
      }
      throw new SniptideError("Cannot reach Sniptide.", undefined, "network_error", null, {
        cause: error,
      })
    }

    try {
      const retryAfter = response.headers.get("retry-after")
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new SniptideError(
          "Sniptide redirected the request.",
          response.status,
          "redirect",
          retryAfter,
        )
      }

      const value = await this.readJsonObject(response, retryAfter, () => timedOut, options?.signal)

      if (!response.ok) {
        const error = value as Record<string, unknown>
        throw new SniptideError(
          typeof error.message === "string" ? error.message : `HTTP ${response.status}`,
          response.status,
          typeof error.code === "string" ? error.code : undefined,
          retryAfter,
          {
            resolution: typeof error.resolution === "string" ? error.resolution : undefined,
          },
        )
      }

      return value as T
    } finally {
      clearTimeout(timer)
      options?.signal?.removeEventListener("abort", onAbort)
    }
  }

  private async readJsonObject(
    response: Response,
    retryAfter: string | null,
    isTimedOut: () => boolean,
    callerSignal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    let bytes: Uint8Array
    try {
      if (!response.body) {
        throw new Error("Empty response body.")
      }
      const reader = response.body.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      try {
        while (true) {
          const part = await reader.read()
          if (part.done) break
          size += part.value.byteLength
          if (size > this.config.maxResponseBytes) {
            await reader.cancel()
            throw new SniptideError(
              "Sniptide returned a response larger than the configured limit.",
              response.status,
              "invalid_response",
              retryAfter,
            )
          }
          chunks.push(part.value)
        }
      } finally {
        reader.releaseLock()
      }
      bytes = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
      }
    } catch (error) {
      if (error instanceof SniptideError) throw error
      if (isTimedOut()) {
        throw new SniptideError("Request timed out.", undefined, "timeout", null, { cause: error })
      }
      if (callerSignal?.aborted) {
        throw new SniptideError("Request aborted.", undefined, "aborted", null, {
          cause: callerSignal.reason ?? error,
        })
      }
      throw new SniptideError(
        "Sniptide returned an invalid or oversized response.",
        response.status,
        "invalid_response",
        retryAfter,
        { cause: error },
      )
    }

    try {
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Expected a JSON object.")
      }
      return value as Record<string, unknown>
    } catch (error) {
      throw new SniptideError(
        "Sniptide returned an invalid or oversized response.",
        response.status,
        "invalid_response",
        retryAfter,
        { cause: error },
      )
    }
  }
}

import type { SniptideErrorCode } from "./types.js"

export function parseRetryAfter(value: string | null | undefined): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed)
    return Number.isFinite(seconds) ? seconds : null
  }
  const timestamp = Date.parse(trimmed)
  if (Number.isNaN(timestamp)) return null
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000))
}

export interface SniptideErrorInit {
  resolution?: string
  cause?: unknown
}

export class SniptideError extends Error {
  public readonly retryAfterSeconds: number | null
  public readonly resolution?: string

  constructor(
    message: string,
    public status?: number,
    public code?: SniptideErrorCode,
    public retryAfter?: string | null,
    init?: SniptideErrorInit,
  ) {
    super(message, init?.cause === undefined ? undefined : { cause: init.cause })
    this.name = "SniptideError"
    this.retryAfterSeconds = parseRetryAfter(retryAfter)
    if (init?.resolution !== undefined) this.resolution = init.resolution
  }
}

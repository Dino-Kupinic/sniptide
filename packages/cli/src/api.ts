import { readJson, ResponseTooLargeError } from "@sniptide/contracts/http"

import type { Config } from "./config"
import { record } from "./contract"
import { CliError } from "./errors"

export class Api {
  constructor(private config: Config) {}

  async request(
    endpoint: string,
    body?: unknown,
    method: "GET" | "POST" | "PUT" | "DELETE" = body === undefined ? "GET" : "POST",
  ): Promise<Record<string, unknown>> {
    if (!this.config.token || /[\r\n]/.test(this.config.token)) {
      throw new CliError(
        "Set SNIPTIDE_TOKEN or run sniptide login --token-stdin.",
        "AUTH_REQUIRED",
        3,
      )
    }
    let response: Response
    try {
      const init: RequestInit = {
        method,
        headers: {
          Authorization: `Bearer ${this.config.token}`,
          Accept: "application/json",
          // Lets the server record that a paste came from the CLI.
          "X-Sniptide-Client": "cli",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        redirect: "manual",
        signal: AbortSignal.timeout(30_000),
      }
      if (body !== undefined) init.body = JSON.stringify(body)
      response = await fetch(`${this.config.baseUrl}/api/v1/${endpoint}`, init)
    } catch {
      throw new CliError(
        "Cannot reach Sniptide. Check the base URL and connection.",
        "NETWORK_ERROR",
        1,
      )
    }
    if (response.status === 401)
      throw new CliError("The API token is invalid or revoked.", "UNAUTHORIZED", 3)
    if (response.status === 403)
      throw new CliError("The API token lacks the required scope.", "FORBIDDEN", 3)
    if (response.status >= 300 && response.status < 400) {
      throw new CliError(
        "Sniptide redirected the request. Set the final instance URL explicitly.",
        "REDIRECT",
        1,
      )
    }
    if (response.status === 404) {
      throw new CliError(
        "Not found. Check the id or name, and that the instance runs a Sniptide version with the CLI API.",
        "NOT_FOUND",
        1,
      )
    }
    if (response.status === 413)
      throw new CliError(
        "Sniptide refused the size: the paste or your account's storage is over its limit.",
        "TOO_LARGE",
        1,
      )
    if (response.status === 412)
      throw new CliError(
        "The env group changed since this file was pulled. Pull it again with --force, or push with --force to replace it.",
        "CONFLICT",
        1,
      )
    if (!response.ok) {
      const retry = response.headers.get("retry-after")
      const suffix =
        response.status === 429 && retry && /^\d+$/.test(retry)
          ? ` Retry after ${retry} seconds.`
          : ""
      // Do not echo an untrusted response body: it may contain credentials or request content.
      throw new CliError(`Sniptide returned HTTP ${response.status}.${suffix}`, "API_ERROR", 1)
    }
    try {
      return record(await readJson(response))
    } catch (error) {
      if (error instanceof ResponseTooLargeError)
        throw new CliError("API response exceeds 25 MiB.", "RESPONSE_TOO_LARGE", 1)
      if (error instanceof CliError) throw error
      throw new CliError("Sniptide returned an invalid JSON response.", "INVALID_RESPONSE", 1)
    }
  }
}

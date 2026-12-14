import type { CaptureInput, Paste, SettingsInput, SniptideClient, Visibility } from "@sniptide/sdk"

import { messages } from "./messages"

export type Expiry = NonNullable<SettingsInput["expiry"]>

export const VISIBILITIES: Visibility[] = ["unlisted", "public", "private"]
export const EXPIRIES: Expiry[] = ["never", "1h", "1d", "1w", "1m", "1y"]

export interface ShareOptions {
  visibility: Visibility
  expiry: Expiry

  password: string | null
}

export const DEFAULT_OPTIONS: ShareOptions = {
  visibility: "unlisted",
  expiry: "never",
  password: null,
}

export function rememberedOptions(value: unknown): ShareOptions {
  const stored = (value && typeof value === "object" ? value : {}) as Partial<ShareOptions>
  return {
    visibility:
      VISIBILITIES.find((item) => item === stored.visibility) ?? DEFAULT_OPTIONS.visibility,
    expiry: EXPIRIES.find((item) => item === stored.expiry) ?? DEFAULT_OPTIONS.expiry,
    password: null,
  }
}

export function summarize(options: ShareOptions) {
  const parts = [messages.visibilityNames[options.visibility]]
  parts.push(
    options.expiry === "never"
      ? "never expires"
      : `expires ${messages.expiryNames[options.expiry].toLowerCase()}`,
  )
  if (options.password) parts.push("password protected")
  return parts.join(", ")
}

export class ShareOptionsError extends Error {
  constructor() {
    super(messages.optionsNotSet)
    this.name = "ShareOptionsError"
  }
}

type Run = <T>(call: (client: SniptideClient) => Promise<T>) => Promise<T>

export async function share(
  run: Run,
  capture: CaptureInput,
  options: ShareOptions,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<Paste> {
  const needsSettings = options.expiry !== "never" || options.password !== null
  const { paste } = await run((client) =>
    client.createPaste(
      { ...capture, visibility: needsSettings ? "private" : options.visibility },
      idempotencyKey,
    ),
  )
  if (!needsSettings) return paste
  try {
    const updated = await run((client) =>
      client.updateSettings(paste.id, {
        visibility: options.visibility,
        ...(options.expiry === "never" ? {} : { expiry: options.expiry }),
        ...(options.password === null ? {} : { password: options.password }),
      }),
    )
    return { ...paste, ...updated.paste }
  } catch {
    await run((client) => client.trashPaste(paste.id)).catch(() => {})
    throw new ShareOptionsError()
  }
}

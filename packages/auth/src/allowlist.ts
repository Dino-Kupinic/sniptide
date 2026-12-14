import { APIError } from "better-auth/api"

const INVITE_ONLY_MESSAGE =
  "This email isn't on this server's invite list. Ask the administrator for an invite."

export function parseAllowlist(value?: string): Set<string> | undefined {
  const emails = (value ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
  return emails.length ? new Set(emails) : undefined
}

const SIGN_UP_CLOSED_MESSAGE = "Sign-up is closed on this instance."

export type SignUpMode = boolean | "first"

export async function isSignUpClosedFor(mode: SignUpMode, hasAccounts: () => Promise<boolean>) {
  if (mode === "first") return hasAccounts()
  return !mode
}

export async function assertSignUpOpen(mode: SignUpMode, hasAccounts: () => Promise<boolean>) {
  if (await isSignUpClosedFor(mode, hasAccounts))
    throw new APIError("FORBIDDEN", { message: SIGN_UP_CLOSED_MESSAGE, code: "sign_up_closed" })
}

export function assertAllowed(allowlist: Set<string> | undefined, email: unknown) {
  if (!allowlist) return
  if (typeof email === "string" && allowlist.has(email.trim().toLowerCase())) return
  throw new APIError("FORBIDDEN", { message: INVITE_ONLY_MESSAGE, code: "invite_only" })
}

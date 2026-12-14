"use server"

import { user } from "@workspace/db/schema"
import { isAPIError } from "better-auth/api"
import { eq } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { z } from "zod"

import { getAuth, getSession, isDemoMode, isEmailAvailable } from "@/lib/auth"
import { getDb } from "@/lib/db"
import { actionError } from "@/lib/i18n/action-errors"

import { hasPassword, linkedAccountId, sessionToken } from "./store"

type Result = { ok: true } | { ok: false; error: string }

function errorCode(error: unknown) {
  if (!isAPIError(error)) return null
  return typeof error.body?.code === "string" ? error.body.code : null
}

const ACCOUNT_PATH = "/settings?tab=account"

async function failure(error: unknown, fallback: Parameters<typeof actionError>[0]) {
  if (isDemoMode() && isAPIError(error) && error.statusCode === 403)
    return { ok: false as const, error: await actionError("demoLocked") }
  return { ok: false as const, error: await actionError(fallback) }
}

const emailSchema = z.object({
  newEmail: z.email().max(254),
  password: z.string().max(128).optional(),
})

export async function changeEmail(
  input: z.input<typeof emailSchema>,
): Promise<{ ok: true; status: "changed" | "confirm" } | { ok: false; error: string }> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInAccount") }
  const parsed = emailSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: await actionError("emailInvalid") }
  const newEmail = parsed.data.newEmail.trim().toLowerCase()

  const db = getDb()
  const [before] = await db
    .select({ email: user.email, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, session.user.id))
  if (!before) return { ok: false, error: await actionError("signInAccount") }
  if (newEmail === before.email.toLowerCase())
    return { ok: false, error: await actionError("emailSame") }
  if (before.emailVerified && !isEmailAvailable())
    return { ok: false, error: await actionError("emailDeliveryOff") }

  const auth = await getAuth()
  const requestHeaders = await headers()
  if (await hasPassword(session.user.id)) {
    if (!parsed.data.password) return { ok: false, error: await actionError("wrongPassword") }
    try {
      await auth.api.verifyPassword({
        headers: requestHeaders,
        body: { password: parsed.data.password },
      })
    } catch (error) {
      if (errorCode(error) === "INVALID_PASSWORD")
        return { ok: false, error: await actionError("wrongPassword") }
      return failure(error, "emailChangeFailed")
    }
  }

  try {
    await auth.api.changeEmail({
      headers: requestHeaders,
      body: { newEmail, callbackURL: ACCOUNT_PATH },
    })
  } catch (error) {
    return failure(error, "emailChangeFailed")
  }

  if (before.emailVerified) return { ok: true, status: "confirm" }

  const [after] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, session.user.id))
  if (after?.email !== newEmail) return { ok: false, error: await actionError("emailUnavailable") }
  revalidatePath("/", "layout")
  return { ok: true, status: "changed" }
}

const passwordSchema = z.string().min(8).max(128)

export async function setPassword(newPassword: string): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInAccount") }
  const parsed = passwordSchema.safeParse(newPassword)
  if (!parsed.success)
    return {
      ok: false,
      error: await actionError(newPassword.length > 128 ? "passwordTooLong" : "passwordTooShort"),
    }
  try {
    const auth = await getAuth()
    await auth.api.setPassword({ headers: await headers(), body: { newPassword: parsed.data } })
  } catch (error) {
    return failure(error, "passwordSetFailed")
  }
  revalidatePath(ACCOUNT_PATH)
  return { ok: true }
}

export async function revokeSession(sessionId: string): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInAccount") }
  if (isDemoMode()) return { ok: false, error: await actionError("demoLocked") }
  const token = await sessionToken(session.user.id, sessionId)

  if (!token) return { ok: true }
  try {
    const auth = await getAuth()
    await auth.api.revokeSession({ headers: await headers(), body: { token } })
  } catch (error) {
    return failure(error, "sessionRevokeFailed")
  }
  revalidatePath(ACCOUNT_PATH)
  return { ok: true }
}

export async function revokeOtherSessions(): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInAccount") }
  if (isDemoMode()) return { ok: false, error: await actionError("demoLocked") }
  try {
    const auth = await getAuth()
    await auth.api.revokeOtherSessions({ headers: await headers() })
  } catch (error) {
    return failure(error, "sessionRevokeFailed")
  }
  revalidatePath(ACCOUNT_PATH)
  return { ok: true }
}

export async function unlinkProvider(providerId: "github" | "google"): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInAccount") }
  if (providerId !== "github" && providerId !== "google")
    return { ok: false, error: await actionError("invalid") }
  const accountId = await linkedAccountId(session.user.id, providerId)

  if (!accountId) return { ok: true }
  try {
    const auth = await getAuth()
    await auth.api.unlinkAccount({ headers: await headers(), body: { accountId } })
  } catch (error) {
    const code = errorCode(error)
    if (code === "FAILED_TO_UNLINK_LAST_ACCOUNT")
      return { ok: false, error: await actionError("unlinkLast") }

    if (code === "SESSION_EXPIRED") return { ok: false, error: await actionError("signInFresh") }
    return failure(error, "unlinkFailed")
  }
  revalidatePath(ACCOUNT_PATH)
  return { ok: true }
}

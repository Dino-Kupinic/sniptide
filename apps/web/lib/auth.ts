import "server-only"

import { createAuth } from "@workspace/auth"
import { isSignUpClosedFor, parseAllowlist } from "@workspace/auth/allowlist"
import { nextCookies } from "better-auth/next-js"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { cache } from "react"

import { beforeAccountDelete } from "@/lib/account-deletion"
import { RETURN_TO_HEADER, signInPath } from "@/lib/auth-redirect"
import { afterAccountUpdate, optInAtSignUp } from "@/lib/broadcasts/subscription"
import { RESOLVED_IP_HEADER } from "@/lib/client-ip"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import {
  sendEmailChangeConfirmation,
  sendEmailVerification,
  sendPasswordReset,
  sendWelcomeEmail,
} from "@/lib/mail"
import { readPreferences } from "@/lib/preference-store"
import { defaultPreferences } from "@/lib/preferences"

export type SocialProvider = "github" | "google"

let auth: ReturnType<typeof createAuth> | undefined

export async function getAuth() {
  const config = getConfig()
  if (!config.authSecret) throw new Error("BETTER_AUTH_SECRET is not set")

  const smtp = config.smtp
  auth ??= createAuth({
    db: getDb(),
    secret: config.authSecret,
    baseURL: config.appUrl,
    trustedOrigins: config.trustedOrigins,
    cookieDomain: config.cookieDomain,
    cookiePrefix: config.cookiePrefix,
    allowSignUp: config.allowSignUp,
    allowedEmails: config.allowedEmails,
    demo: config.demoMode,
    ipAddressHeaders: [RESOLVED_IP_HEADER],
    github: config.github,
    google: config.google,
    plugins: [nextCookies()],
    emailVerification: smtp ? { sendVerificationEmail: sendEmailVerification } : undefined,
    sendResetPassword: smtp ? sendPasswordReset : undefined,
    sendChangeEmailConfirmation: smtp ? sendEmailChangeConfirmation : undefined,
    sendWelcomeEmail,
    afterUserUpdate: afterAccountUpdate,
    optInAtSignUp,
    beforeUserDelete: beforeAccountDelete,

    errorURL: "/sign-in",
  })
  return auth
}

export async function getSocialProviders(): Promise<SocialProvider[]> {
  const configured = getConfig()

  return (["github", "google"] as const).filter((provider) => configured[provider])
}

export function isEmailAvailable() {
  return Boolean(getConfig().smtp)
}

export async function isSignUpClosed() {
  return isSignUpClosedFor(getConfig().allowSignUp, async () =>
    Boolean(await getDb().query.user.findFirst({ columns: { id: true } })),
  )
}

export function isDemoMode() {
  return getConfig().demoMode
}

export function isInviteOnly() {
  return Boolean(parseAllowlist(getConfig().allowedEmails))
}

export const getSession = cache(async () => {
  const requestHeaders = await headers()
  const cookie = requestHeaders.get("cookie")
  const prefix = getConfig().cookiePrefix || "better-auth"
  if (!cookie?.includes(`${prefix}.session_token=`)) return null
  const auth = await getAuth()

  return auth.api.getSession({ headers: requestHeaders })
})

export async function requireSession() {
  const session = await getSession()
  if (!session) {
    if (isDemoMode()) redirect("/demo")
    redirect(signInPath((await headers()).get(RETURN_TO_HEADER)))
  }

  return session
}

export async function getPreferences() {
  const session = await getSession()
  return session ? readPreferences(session.user.id) : defaultPreferences
}

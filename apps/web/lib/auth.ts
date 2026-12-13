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

// One auth instance per server process, built on first use so `next build` doesn't need the
// secret. Async to keep call sites unchanged from the per-request Workers version.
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
    // GitHub and Google failures show on the sign-in page instead of Better Auth's error page.
    errorURL: "/sign-in",
  })
  return auth
}

export async function getSocialProviders(): Promise<SocialProvider[]> {
  const configured = getConfig()

  return (["github", "google"] as const).filter((provider) => configured[provider])
}

// True when SMTP is configured, which password reset and verified email changes depend on.
export function isEmailAvailable() {
  return Boolean(getConfig().smtp)
}

// True while nobody can create an account: ALLOW_SIGN_UP=false, or ALLOW_SIGN_UP=first once an
// account exists. Existing accounts sign in as usual.
export async function isSignUpClosed() {
  return isSignUpClosedFor(getConfig().allowSignUp, async () =>
    Boolean(await getDb().query.user.findFirst({ columns: { id: true } })),
  )
}

// True on a public demo instance (DEMO_MODE=true): visitors are signed in to a shared guest account
// with example data (lib/demo).
export function isDemoMode() {
  return getConfig().demoMode
}

// True while ALLOWED_EMAILS limits sign-up to invited addresses. The sign-up page says so; the
// server refuses every other email, by password or by GitHub and Google alike.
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

// For pages behind sign-in: returns the session or sends the visitor to /sign-in, which brings
// them back afterwards when the page is one ?next= accepts, such as /new?template=claude-md.
export async function requireSession() {
  const session = await getSession()
  if (!session) {
    // On a demo instance anyone without a session becomes the guest instead of seeing sign-in.
    if (isDemoMode()) redirect("/demo")
    redirect(signInPath((await headers()).get(RETURN_TO_HEADER)))
  }

  return session
}

// The signed-in user's Settings preferences, or the defaults for visitors.
export async function getPreferences() {
  const session = await getSession()
  return session ? readPreferences(session.user.id) : defaultPreferences
}

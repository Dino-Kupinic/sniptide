import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2"
import type { Database } from "@workspace/db"
import { hasHeldPastes } from "@workspace/db/moderation"
import * as schema from "@workspace/db/schema"
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth"
import { APIError, createAuthMiddleware } from "better-auth/api"
import { username } from "better-auth/plugins/username"
import { and, eq } from "drizzle-orm"

import { assertAllowed, assertSignUpOpen, parseAllowlist, type SignUpMode } from "./allowlist"
import { DEMO_LOCKED_MESSAGE, DEMO_LOCKED_PATHS } from "./demo"
import { generateUsername } from "./generate-username"
import { boundUserFields } from "./user-fields"
import { isValidUsername } from "./username"

export interface OAuthCredentials {
  clientId: string
  clientSecret: string
}

export interface AuthConfig {
  db: Database
  secret: string
  baseURL?: string
  trustedOrigins?: string
  // Domain to share the session cookie across subdomains (sniptide.com for app.sniptide.com and
  // the landing page). Leave unset to keep the cookie on the app's own host.
  cookieDomain?: string
  // Prefix for Better Auth's cookie names (`<prefix>.session_token`), "better-auth" when unset.
  // Give each deployment that shares a cookie domain with another its own, so one deployment's
  // session cookie is never read by another that can't verify it.
  cookiePrefix?: string
  // Request headers that name the client's IP for rate limiting, most trusted first.
  ipAddressHeaders?: string[]
  // Better Auth turns its rate limits on in production only unless told otherwise.
  rateLimitEnabled?: boolean
  // False closes sign-up for everyone, whatever allowedEmails says, and "first" closes it once
  // one account exists. Existing accounts keep signing in. Defaults to open.
  allowSignUp?: SignUpMode
  // Comma-separated emails that may create an account. Unset or empty leaves sign-up open.
  allowedEmails?: string
  // True on a public demo instance (DEMO_MODE): everyone shares one guest account, so the calls
  // that would change or remove its sign-in details are refused.
  demo?: boolean
  // Providers without credentials are left out, so the sign-in page can hide or disable them.
  github?: OAuthCredentials
  google?: OAuthCredentials
  emailVerification?: Pick<
    NonNullable<BetterAuthOptions["emailVerification"]>,
    "sendVerificationEmail"
  >
  // The three senders below need an email transport. Without one, password reset is off and an
  // email change applies at once (no address is verified then, so there's nothing to confirm).
  sendResetPassword?: NonNullable<BetterAuthOptions["emailAndPassword"]>["sendResetPassword"]
  // Asks the current, verified address to approve a change before the new one is verified.
  sendChangeEmailConfirmation?: NonNullable<
    NonNullable<BetterAuthOptions["user"]>["changeEmail"]
  >["sendChangeEmailConfirmation"]
  // Sends the welcome email. Called once per account, after its first session starts, so an
  // invited account gets it after verifying its email. Errors are logged and never block sign-in.
  sendWelcomeEmail?: (
    user: { id: string; email: string; name: string },
    request?: Request,
  ) => Promise<void>
  // Called after any change to an account and before an account is deleted, so the app can keep
  // copies of the email address elsewhere, such as an email provider's contact list, in step.
  afterUserUpdate?: (user: { id: string; email: string }) => Promise<void>
  // Called after an email sign-up whose form ticked `productEmails`, so the app can record the
  // subscription. Errors are logged and never block the sign-up.
  optInAtSignUp?: (user: { id: string; email: string; emailVerified: boolean }) => Promise<void>
  beforeUserDelete?: (user: { id: string; email: string }) => Promise<void>
  // Where GitHub and Google sign-in failures land, with the reason as ?error=<code>.
  errorURL?: string
  plugins?: BetterAuthPlugin[]
}

export function createAuth({
  db,
  secret,
  baseURL,
  trustedOrigins,
  cookieDomain,
  cookiePrefix,
  ipAddressHeaders,
  rateLimitEnabled,
  allowSignUp = true,
  allowedEmails,
  demo = false,
  github,
  google,
  emailVerification,
  sendResetPassword,
  sendChangeEmailConfirmation,
  sendWelcomeEmail,
  afterUserUpdate,
  optInAtSignUp,
  beforeUserDelete,
  errorURL,
  plugins = [],
}: AuthConfig) {
  const allowlist = parseAllowlist(allowedEmails)
  const hasAccounts = async () => Boolean(await db.query.user.findFirst({ columns: { id: true } }))

  return betterAuth({
    database: drizzleAdapter(db, { provider: "pg", schema }),
    secret,
    baseURL,
    trustedOrigins: trustedOrigins
      ?.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    advanced: {
      ...(ipAddressHeaders?.length ? { ipAddress: { ipAddressHeaders } } : {}),
      ...(cookiePrefix ? { cookiePrefix } : {}),
      ...(cookieDomain ? { crossSubDomainCookies: { enabled: true, domain: cookieDomain } } : {}),
    },
    // In Postgres rather than memory, so limits hold across restarts and deploys.
    rateLimit: { enabled: rateLimitEnabled, storage: "database", modelName: "authRateLimit" },
    emailVerification: emailVerification && {
      ...emailVerification,
      sendOnSignUp: Boolean(allowlist),
      autoSignInAfterVerification: true,
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: !allowlist,
      sendResetPassword,
      // Whoever reset the password gets the only session; a stolen session ends with it.
      revokeSessionsOnPasswordReset: true,
    },
    account: {
      accountLinking: {
        // Linking from Settings happens while signed in, so the GitHub or Google account may use
        // another address than the Sniptide one. Sign-in still links only matching, verified
        // emails on its own.
        allowDifferentEmails: true,
      },
    },
    ...(errorURL ? { onAPIError: { errorURL } } : {}),
    user: {
      additionalFields: {
        // Settings page preferences as JSON; parsed and validated in the web app.
        preferences: { type: "string", required: false, input: true },
        pendingInvitation: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
          returned: false,
        },
        welcomePending: {
          type: "boolean",
          required: false,
          defaultValue: false,
          input: false,
          returned: false,
        },
      },
      changeEmail: {
        enabled: true,
        updateEmailWithoutVerification: !emailVerification?.sendVerificationEmail && !allowlist,
        sendChangeEmailConfirmation,
      },
      deleteUser: {
        enabled: true,
        // A paste under a legal hold can't be deleted, and deleting the account would delete it,
        // so the account stays until the hold ends. The message doesn't say why.
        beforeDelete: async (user) => {
          if (await hasHeldPastes(db, user.id))
            throw new APIError("FORBIDDEN", {
              code: "ACCOUNT_DELETION_UNAVAILABLE",
              message:
                "This account can't be deleted right now. Contact the operator of this instance.",
            })
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (demo && DEMO_LOCKED_PATHS.has(ctx.path))
          throw new APIError("FORBIDDEN", { message: DEMO_LOCKED_MESSAGE })
        if (ctx.path === "/sign-up/email") {
          await assertSignUpOpen(allowSignUp, hasAccounts)
          assertAllowed(allowlist, ctx.body?.email)
          if (allowlist && !emailVerification?.sendVerificationEmail)
            throw new APIError("FORBIDDEN", {
              code: "EMAIL_VERIFICATION_UNAVAILABLE",
              message: "Invited accounts need email verification. Contact the administrator.",
            })
        }
      }),
    },
    databaseHooks: {
      user: {
        // Covers email sign-up and the first GitHub or Google sign-in alike.
        create: {
          before: async (user) => {
            await assertSignUpOpen(allowSignUp, hasAccounts)
            assertAllowed(allowlist, user.email)
            const pendingInvitation = Boolean(allowlist && user.emailVerified !== true)
            if (pendingInvitation && !emailVerification?.sendVerificationEmail)
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_VERIFICATION_UNAVAILABLE",
                message: "Invited accounts need email verification. Contact the administrator.",
              })
            // Every account gets a username, so its public profile has an address. GitHub sign-ups
            // arrive with one picked from the login (see socialProviders below); Google sign-ups
            // and accounts created without one get one from their display name.
            const username =
              typeof user.username === "string" && user.username
                ? {}
                : await generateUsername(db, [user.name]).then((value) => ({
                    username: value,
                    displayUsername: value,
                  }))
            return {
              data: {
                ...boundUserFields(user, "create"),
                ...username,
                pendingInvitation,
                welcomePending: true,
              },
            }
          },
          // The sign-up form's product email box arrives as an extra body field, which Better Auth
          // passes through without storing.
          after: async (user, ctx) => {
            const body = ctx?.body as { productEmails?: unknown } | undefined
            if (!optInAtSignUp || ctx?.path !== "/sign-up/email" || body?.productEmails !== true)
              return
            await optInAtSignUp({
              id: user.id,
              email: user.email,
              emailVerified: user.emailVerified === true,
            }).catch((error) => console.error("Product email opt-in at sign-up failed", error))
          },
        },
        update: {
          before: async (user) => ({
            data: {
              ...boundUserFields(user, "update"),
              ...(user.emailVerified === true ? { pendingInvitation: false } : {}),
            },
          }),
          after: async (user) => {
            if (!afterUserUpdate) return
            await afterUserUpdate(user).catch((error) =>
              console.error("After user update failed", error),
            )
          },
        },
        // Failures are logged and never block the deletion the person asked for.
        delete: {
          before: async (user) => {
            if (!beforeUserDelete) return
            await beforeUserDelete(user).catch((error) =>
              console.error("Before user delete failed", error),
            )
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await db.query.user.findFirst({
              columns: {
                pendingInvitation: true,
                emailVerified: true,
                suspendedAt: true,
              },
              where: { id: session.userId },
            })
            if (user?.suspendedAt)
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_SUSPENDED",
                message: "This account is suspended. Contact the operator of this instance.",
              })
            if (user?.pendingInvitation && user.emailVerified !== true)
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_NOT_VERIFIED",
                message: "Verify your email before signing in.",
              })
          },
          // The first session of an account claims its welcome email. The update matches only
          // while the flag is set, so concurrent sign-ins send one email between them. The flag
          // clears without SMTP too, so turning SMTP on later doesn't greet old accounts.
          after: async (session, ctx) => {
            const [welcomed] = await db
              .update(schema.user)
              .set({ welcomePending: false })
              .where(
                and(
                  eq(schema.user.id, session.userId),
                  eq(schema.user.welcomePending, true),
                  eq(schema.user.pendingInvitation, false),
                ),
              )
              .returning({
                id: schema.user.id,
                email: schema.user.email,
                name: schema.user.name,
              })
            if (!welcomed || !sendWelcomeEmail) return
            // Server-side API calls carry headers without a request; the email's language reads
            // the locale cookie and Accept-Language from either.
            const request =
              ctx?.request ??
              (ctx?.headers
                ? new Request("http://localhost/", { headers: ctx.headers })
                : undefined)
            void sendWelcomeEmail(welcomed, request).catch((error) =>
              console.error("Welcome email failed", error),
            )
          },
        },
      },
    },
    socialProviders: {
      ...(github
        ? {
            github: {
              ...github,
              // Better Auth applies this to the new account only; later sign-ins leave the
              // username alone, so a rename in Settings sticks.
              mapProfileToUser: async (profile) => ({
                username: await generateUsername(db, [profile.login, profile.name]),
              }),
            },
          }
        : {}),
      ...(google ? { google } : {}),
    },
    plugins: [
      username({
        minUsernameLength: 3,
        maxUsernameLength: 30,
        usernameValidator: isValidUsername,
      }),
      ...plugins,
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>

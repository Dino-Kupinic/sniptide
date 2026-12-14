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

  cookieDomain?: string

  cookiePrefix?: string

  ipAddressHeaders?: string[]

  rateLimitEnabled?: boolean

  allowSignUp?: SignUpMode

  allowedEmails?: string

  demo?: boolean

  github?: OAuthCredentials
  google?: OAuthCredentials
  emailVerification?: Pick<
    NonNullable<BetterAuthOptions["emailVerification"]>,
    "sendVerificationEmail"
  >

  sendResetPassword?: NonNullable<BetterAuthOptions["emailAndPassword"]>["sendResetPassword"]

  sendChangeEmailConfirmation?: NonNullable<
    NonNullable<BetterAuthOptions["user"]>["changeEmail"]
  >["sendChangeEmailConfirmation"]

  sendWelcomeEmail?: (
    user: { id: string; email: string; name: string },
    request?: Request,
  ) => Promise<void>

  afterUserUpdate?: (user: { id: string; email: string }) => Promise<void>

  optInAtSignUp?: (user: { id: string; email: string; emailVerified: boolean }) => Promise<void>
  beforeUserDelete?: (user: { id: string; email: string }) => Promise<void>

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

      revokeSessionsOnPasswordReset: true,
    },
    account: {
      accountLinking: {
        allowDifferentEmails: true,
      },
    },
    ...(errorURL ? { onAPIError: { errorURL } } : {}),
    user: {
      additionalFields: {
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

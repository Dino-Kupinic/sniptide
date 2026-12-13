import { mock } from "bun:test"

import { createTranslator } from "next-intl"

import { localeCookie, resolveLocale } from "@/lib/i18n/config"
import { loadMessages } from "@/lib/i18n/messages"

import { validateTestDatabaseUrl } from "./database-url"
import { request } from "./request"

if (process.env.TEST_DATABASE_URL) {
  validateTestDatabaseUrl(process.env.TEST_DATABASE_URL)
}

// Stand-ins for what only exists inside a Next request.
mock.module("server-only", () => ({}))

let auth: unknown

mock.module("@/lib/auth", () => ({
  // The real better-auth on the test database, for the /api/auth route.
  getAuth: async () => {
    if (!auth) {
      const [{ createAuth }, { getDb }] = await Promise.all([
        import("@workspace/auth"),
        import("@/lib/db"),
      ])
      auth = createAuth({
        db: getDb(),
        secret: "test-secret-that-is-long-enough-for-better-auth",
        baseURL: "http://localhost:3000",
      })
    }
    return auth
  },
  getSession: async () =>
    request.viewer ? { user: { id: request.viewer, username: request.username } } : null,

  getSocialProviders: async () => [],
  isSignUpClosed: async () => false,
  isDemoMode: () => false,
  isEmailAvailable: () => Boolean(process.env.SMTP_HOST),
  getPreferences: async () => ({
    indentation: "2",
    secretDetection: true,
    lineNumbers: true,
    defaultVisibility: "unlisted",
    defaultExpiry: "never",
    defaultBurnAfterRead: false,
  }),
}))

mock.module("next/cache", () => ({ revalidatePath: () => {} }))

mock.module("next-intl/server", () => ({
  getLocale: async () =>
    resolveLocale(request.cookies.get(localeCookie), request.headers.get("accept-language")),
  getMessages: async () =>
    loadMessages(
      resolveLocale(request.cookies.get(localeCookie), request.headers.get("accept-language")),
    ),
  getTranslations: async (namespace?: string) => {
    const locale = resolveLocale(
      request.cookies.get(localeCookie),
      request.headers.get("accept-language"),
    )
    return createTranslator({
      locale,
      messages: await loadMessages(locale),
      namespace,
      timeZone: "UTC",
    })
  },
}))

mock.module("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...request.cookies].map(([name, value]) => ({ name, value })),
    get: (name: string) => {
      const value = request.cookies.get(name)
      return value === undefined ? undefined : { name, value }
    },
    set: (name: string, value: string) => void request.cookies.set(name, value),
    delete: (name: string) => void request.cookies.delete(name),
  }),
  headers: async () => request.headers,
}))

mock.module("next/cache", () => ({ revalidatePath: () => {} }))

// Brings the test database up to date once, before the first test file.
if (process.env.TEST_DATABASE_URL) {
  const { migrate } = await import("./harness")
  await migrate()
}

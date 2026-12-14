import "server-only"

import { account, session } from "@workspace/db/schema"
import { and, desc, eq, gt } from "drizzle-orm"

import { getDb } from "@/lib/db"

export type LinkedProvider = "github" | "google"

interface SessionSummary {
  id: string
  current: boolean
  browser: string | null
  os: string | null
  ipAddress: string | null
  createdAt: number
  lastActiveAt: number
}

export interface AccountSecurity {
  hasPassword: boolean
  linked: { provider: LinkedProvider; linkedAt: number }[]
  sessions: SessionSummary[]
}

const BROWSERS: [RegExp, string][] = [
  [/Edg\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Firefox\//, "Firefox"],
  [/Chrome\//, "Chrome"],
  [/Safari\//, "Safari"],
  [/curl\//, "curl"],
]

const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/Mac OS X|Macintosh/, "macOS"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Linux/, "Linux"],
]

export function describeUserAgent(userAgent: string | null) {
  if (!userAgent) return { browser: null, os: null }
  return {
    browser: BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null,
    os: SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1] ?? null,
  }
}

export async function readAccountSecurity(
  userId: string,
  currentSessionId: string,
): Promise<AccountSecurity> {
  const db = getDb()
  const [accounts, sessions] = await Promise.all([
    db
      .select({
        providerId: account.providerId,
        password: account.password,
        createdAt: account.createdAt,
      })
      .from(account)
      .where(eq(account.userId, userId)),
    db
      .select({
        id: session.id,
        ipAddress: session.ipAddress,
        userAgent: session.userAgent,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      })
      .from(session)
      .where(and(eq(session.userId, userId), gt(session.expiresAt, new Date())))
      .orderBy(desc(session.updatedAt))
      .limit(50),
  ])

  return {
    hasPassword: accounts.some((row) => row.providerId === "credential" && Boolean(row.password)),
    linked: accounts.flatMap((row) =>
      row.providerId === "github" || row.providerId === "google"
        ? [{ provider: row.providerId, linkedAt: row.createdAt.getTime() }]
        : [],
    ),
    sessions: sessions
      .map((row) => ({
        id: row.id,
        current: row.id === currentSessionId,
        ...describeUserAgent(row.userAgent),
        ipAddress: row.ipAddress,
        createdAt: row.createdAt.getTime(),
        lastActiveAt: row.updatedAt.getTime(),
      }))

      .sort((a, b) => Number(b.current) - Number(a.current)),
  }
}

export async function sessionToken(userId: string, sessionId: string) {
  const [row] = await getDb()
    .select({ token: session.token })
    .from(session)
    .where(and(eq(session.userId, userId), eq(session.id, sessionId)))
  return row?.token ?? null
}

export async function hasPassword(userId: string) {
  const [row] = await getDb()
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
  return Boolean(row?.password)
}

export async function linkedAccountId(userId: string, providerId: LinkedProvider) {
  const [row] = await getDb()
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, providerId)))
  return row?.id ?? null
}

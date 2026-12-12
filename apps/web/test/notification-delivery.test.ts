import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import net, { type Socket } from "node:net"
import { createAuth } from "@workspace/auth"
import { notification, paste, user, winbackEmail } from "@workspace/db/schema"
import { eq } from "drizzle-orm"
import { GET as openNotification } from "@/app/api/notifications/[id]/open/route"
import { GET, POST } from "@/app/api/notifications/unsubscribe/route"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import { setLocale } from "@/lib/i18n/actions"
import { localeCookie } from "@/lib/i18n/config"
import { sendEmailVerification, sendPasswordReset, sendWelcomeEmail } from "@/lib/mail"
import { deliverNotificationEmails } from "@/lib/notifications/email"
import { notifyExpiringPastes } from "@/lib/notifications/expiring"
import { recordNotifications } from "@/lib/notifications/record"
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/notifications/store"
import { NOTIFICATION_KINDS } from "@/lib/notifications/types"
import {
  createUnsubscribeToken,
  unsubscribeNotificationEmail,
  verifyUnsubscribeToken,
} from "@/lib/notifications/unsubscribe"
import { sharePaste, unsharePaste } from "@/lib/pastes/shares"
import { readSharedPaste, revealSharedPaste } from "@/lib/pastes/store"
import { drainVisits } from "@/lib/pastes/visits"
import { readPreferences } from "@/lib/preference-store"
import { parsePreferences } from "@/lib/preferences-schema"
import {
  updateNotificationPreference,
  updatePreferences,
  updateReminderEmails,
} from "@/lib/settings-actions"
import { deliverWinbackEmails } from "@/lib/winback/deliver"
import { hasDatabase, resetDatabase, seedPaste, seedUser, signInAs } from "./harness"
import { request } from "./request"

const DAY = 86_400_000
const describeDb = hasDatabase ? describe : describe.skip
const envKeys = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_FROM",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_SECURE",
  "SMTP_REQUIRE_TLS",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_SECRET",
  "NOTIFICATION_EMAIL_CONCURRENCY",
  "WELCOME_EMAIL",
  "WINBACK_EMAIL",
  "WINBACK_REPLY_TO",
  "WINBACK_EMAIL_BATCH",
  "SNIPTIDE_EDITION",
]

async function smtpSink() {
  const sockets = new Set<Socket>()
  const messages: string[] = []
  const timers = new Set<ReturnType<typeof setInterval>>()
  let mode: "accept" | "reject" | "stall" | "stall-first" = "accept"
  let attempts = 0
  let opened = 0
  let peakConnections = 0
  const server = net.createServer((socket) => {
    sockets.add(socket)
    const connectionNumber = ++opened
    peakConnections = Math.max(peakConnections, sockets.size)
    socket.on("error", () => {})
    socket.once("close", () => sockets.delete(socket))
    socket.write("220 localhost test SMTP\r\n")
    let buffer = ""
    let data: string[] | null = null
    socket.on("data", (chunk) => {
      buffer += chunk.toString()
      while (buffer.includes("\r\n")) {
        const end = buffer.indexOf("\r\n")
        const line = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (data) {
          if (line === ".") {
            messages.push(data.join("\r\n"))
            data = null
            socket.write("250 queued\r\n")
          } else data.push(line)
        } else if (/^(EHLO|HELO)/i.test(line)) socket.write("250 localhost\r\n")
        else if (/^MAIL FROM:/i.test(line)) {
          attempts++
          if (mode === "reject") socket.write("451 temporary failure\r\n")
          else if (mode === "stall" || (mode === "stall-first" && connectionNumber === 1)) {
            socket.write("250-waiting\r\n")
            const timer = setInterval(() => socket.write("250-still waiting\r\n"), 2_000)
            timers.add(timer)
            socket.once("close", () => {
              clearInterval(timer)
              timers.delete(timer)
            })
          } else socket.write("250 sender ok\r\n")
        } else if (/^RCPT TO:/i.test(line)) socket.write("250 recipient ok\r\n")
        else if (line === "DATA") {
          data = []
          socket.write("354 send message\r\n")
        } else if (line === "QUIT") socket.end("221 bye\r\n")
        else socket.write("250 ok\r\n")
      }
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("SMTP sink has no port")
  return {
    port: address.port,
    messages,
    setMode(next: typeof mode) {
      mode = next
    },
    get attempts() {
      return attempts
    },
    get connections() {
      return sockets.size
    },
    get opened() {
      return opened
    },
    get peakConnections() {
      return peakConnections
    },
    async close() {
      for (const timer of timers) clearInterval(timer)
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
async function queueViews(slug = "secret-slug") {
  const { id } = await seedPaste({
    slug,
    owner: "owner",
    title: "Confidential paste title",
    content: "DO NOT EMAIL THIS BODY",
  })
  await recordNotifications(getDb(), [{ userId: "owner", pasteId: id, kind: "views", count: 10 }])
}
async function rows() {
  return getDb().select().from(notification)
}
async function makeDue(fields: Partial<typeof notification.$inferInsert> = {}) {
  await getDb()
    .update(notification)
    .set({ ...fields, emailNextAttemptAt: new Date(Date.now() - 1_000) })
}
async function enable(kind: (typeof NOTIFICATION_KINDS)[number] = "views") {
  expect(await updateNotificationPreference({ kind, channel: "email", enabled: true })).toEqual({
    ok: true,
  })
}

describe("notification preference defaults", () => {
  test("missing, malformed and unversioned values keep in-app alerts and turn email on", () => {
    for (const value of [
      null,
      "{}",
      "bad json",
      '{"notifications":{"views":{"inApp":"false","email":"true"}}}',
      '{"notifications":{"views":{"inApp":true,"email":false}}}',
    ]) {
      for (const kind of NOTIFICATION_KINDS)
        expect(parsePreferences(value).notifications[kind]).toEqual({ inApp: true, email: true })
      expect(parsePreferences(value).reminders).toBe(true)
    }
    expect(
      parsePreferences('{"notifications":{"views":{"inApp":false,"email":true}}}').notifications
        .views,
    ).toEqual({ inApp: false, email: true })
  })
  test("choices saved with the current defaults stay off", () => {
    const saved = parsePreferences(
      JSON.stringify({
        emailDefaults: 2,
        reminders: false,
        notifications: { views: { inApp: true, email: false } },
      }),
    )
    expect(saved.notifications.views).toEqual({ inApp: true, email: false })
    expect(saved.notifications.shared).toEqual({ inApp: true, email: true })
    expect(saved.reminders).toBe(false)
    expect(parsePreferences(JSON.stringify(saved))).toEqual(saved)
  })
})

describeDb("notification email defaults", () => {
  beforeEach(async () => {
    await resetDatabase()
    await seedUser("owner")
  })
  afterAll(resetDatabase)

  test("an account that never chose gets view milestone emails", async () => {
    await queueViews()
    expect((await rows()).map((row) => row.emailStatus)).toEqual(["pending"])
  })
  test("saving another setting keeps email on, and an opt-out stays off", async () => {
    signInAs("owner")
    await getDb()
      .update(user)
      .set({ preferences: '{"notifications":{"views":{"inApp":true,"email":false}}}' })
      .where(eq(user.id, "owner"))
    expect((await updatePreferences({ indentation: "4" })).ok).toBe(true)
    expect((await readPreferences("owner")).notifications.views.email).toBe(true)
    await updateNotificationPreference({ kind: "views", channel: "email", enabled: false })
    expect((await updatePreferences({ indentation: "2" })).ok).toBe(true)
    expect((await readPreferences("owner")).notifications.views.email).toBe(false)
    await queueViews()
    expect((await rows()).map((row) => row.emailStatus)).toEqual(["disabled"])
  })
})

describeDb("notification channel delivery", () => {
  let sink: Awaited<ReturnType<typeof smtpSink>>
  let originalEnv: Map<string, string | undefined>
  beforeEach(async () => {
    originalEnv = new Map(envKeys.map((key) => [key, process.env[key]]))
    for (const key of envKeys) delete process.env[key]
    sink = await smtpSink()
    Object.assign(process.env, {
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(sink.port),
      SMTP_FROM: "sniptide@example.com",
      SMTP_SECURE: "false",
      SMTP_REQUIRE_TLS: "false",
      BETTER_AUTH_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: "test-notification-secret-at-least-32-characters",
    })
    await resetDatabase()
    await seedUser("owner")
    await seedUser("reader")
    await getDb().update(user).set({ emailVerified: true }).where(eq(user.id, "owner"))
    signInAs("owner")
  })
  afterEach(async () => {
    await sink.close()
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  afterAll(resetDatabase)

  test("each kind records its own independent in-app and email choices", async () => {
    const { id } = await seedPaste({ slug: "matrix", owner: "owner" })
    for (const kind of NOTIFICATION_KINDS)
      for (const inApp of [false, true])
        for (const email of [false, true]) {
          expect(
            await updateNotificationPreference({ kind, channel: "inApp", enabled: inApp }),
          ).toEqual({ ok: true })
          await updateNotificationPreference({ kind, channel: "email", enabled: email })
          const key = crypto.randomUUID()
          await recordNotifications(getDb(), [
            { userId: "owner", pasteId: id, kind, dedupeKey: key },
          ])
          const recorded = (await rows()).find((row) => row.dedupeKey === key)
          expect(recorded).toMatchObject({ inApp, emailStatus: email ? "pending" : "disabled" })
          expect(recorded?.emailNextAttemptAt !== null).toBe(email)
        }
    expect(await rows()).toHaveLength(16)
  })
  test("signed-out and malformed preference writes cannot change delivery choices", async () => {
    await updateNotificationPreference({ kind: "views", channel: "email", enabled: false })
    signInAs(null)
    expect(
      (await updateNotificationPreference({ kind: "views", channel: "email", enabled: true })).ok,
    ).toBe(false)
    expect((await updatePreferences({ indentation: "4" })).ok).toBe(false)
    signInAs("owner")
    for (const value of [
      '{"kind":"unknown","channel":"email","enabled":true}',
      '{"kind":"views","channel":"email","enabled":"true"}',
      '{"kind":"views","channel":"email","enabled":true,"userId":"reader"}',
    ])
      expect((await updateNotificationPreference(JSON.parse(value))).ok).toBe(false)
    expect(
      (await updatePreferences(JSON.parse('{"notifications":{"views":{"email":true}}}'))).ok,
    ).toBe(false)
    expect((await readPreferences("owner")).notifications.views).toEqual({
      inApp: true,
      email: false,
    })
  })
  test("email-only events stay out of the bell, badge and read mutations", async () => {
    await updateNotificationPreference({ kind: "views", channel: "inApp", enabled: false })
    await enable()
    await queueViews()
    const [row] = await rows()
    if (!row) throw new Error("expected queued event")
    expect(await listNotifications()).toEqual({ items: [], unread: 0 })
    await markNotificationRead(row.id)
    await markAllNotificationsRead()
    expect((await rows())[0]?.readAt).toBeNull()
    expect(await deliverNotificationEmails()).toEqual({
      sent: 1,
      skipped: 0,
      retried: 0,
      failed: 0,
    })
    expect(sink.messages).toHaveLength(1)
  })
  test("opt-in sends future events only and mail contains no paste metadata", async () => {
    await updateNotificationPreference({ kind: "views", channel: "email", enabled: false })
    await queueViews("before-opt-in")
    await enable()
    await queueViews()
    expect((await deliverNotificationEmails()).sent).toBe(1)
    expect((await rows()).map((row) => row.emailStatus).sort()).toEqual(["disabled", "sent"])
    const message = sink.messages[0] ?? ""
    for (const expected of [
      "Subject: Your paste reached a view milestone",
      "http://localhost:3000/analytics",
      "List-Unsubscribe:",
      "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
      "Content-Type: multipart/alternative",
      "Content-Type: text/plain",
      "Content-Type: text/html",
    ])
      expect(message).toContain(expected)
    for (const secret of [
      "Confidential paste title",
      "DO NOT EMAIL THIS BODY",
      "secret-slug",
      "before-opt-in",
    ])
      expect(message).not.toContain(secret)
  })
  test("notification emails use the language in use when email was turned on", async () => {
    request.cookies.set(localeCookie, "de")
    await enable()
    request.cookies.clear()
    expect((await readPreferences("owner")).locale).toBe("de")
    await queueViews()
    expect((await deliverNotificationEmails()).sent).toBe(1)
    const message = (sink.messages[0] ?? "").replace(/=\r\n/g, "")
    expect(message).toContain("Meilenstein bei den Aufrufen")
    expect(message).toContain('lang=3D"de"')
    expect(message).not.toContain("Confidential paste title")
  })
  test("picking a language while signed in saves it for notification emails", async () => {
    await setLocale("ja")
    request.cookies.clear()
    expect((await readPreferences("owner")).locale).toBe("ja")
  })
  test("real shared, burned, expiring and milestone events reach local SMTP", async () => {
    for (const kind of NOTIFICATION_KINDS) await enable(kind)
    await seedPaste({ slug: "private-secret", owner: "reader", visibility: "private" })
    signInAs("reader")
    await sharePaste("private-secret", "owner", "view")
    await seedPaste({ slug: "burn-secret", owner: "owner", burnAfterRead: true })
    await revealSharedPaste("burn-secret")
    await seedPaste({ slug: "popular-secret", owner: "owner", visibility: "public" })
    await getDb().update(paste).set({ views: 9 }).where(eq(paste.slug, "popular-secret"))
    await readSharedPaste("popular-secret", { visit: true })
    const soon = await seedPaste({
      slug: "expires-secret",
      owner: "owner",
      expiresAt: new Date(Date.now() + 5 * 3_600_000),
    })
    await getDb()
      .update(paste)
      .set({ createdAt: new Date(Date.now() - 3 * DAY) })
      .where(eq(paste.id, soon.id))
    expect(await notifyExpiringPastes()).toBe(1)
    await drainVisits()
    expect((await deliverNotificationEmails()).sent).toBe(4)
    expect((await rows()).map((row) => row.kind).sort()).toEqual([
      "burned",
      "expiring",
      "shared",
      "views",
    ])
    for (const message of sink.messages) {
      expect(message).toContain("To: owner@example.com")
      expect(message).not.toContain("secret")
      expect(message).not.toContain("title-of-")
    }
  })
  test.each(["private", "unlisted"] as const)(
    "%s burn email opens only for the invited account",
    async (visibility) => {
      await enable("shared")
      await updateNotificationPreference({ kind: "shared", channel: "inApp", enabled: false })
      await seedPaste({ slug: "burn-secret", owner: "reader", visibility, burnAfterRead: true })
      signInAs("reader")
      expect(await sharePaste("burn-secret", "owner", "view")).toEqual({ status: "ok" })
      expect((await deliverNotificationEmails()).sent).toBe(1)
      const message = (sink.messages[0] ?? "").replace(/=\r\n/g, "")
      expect(message).not.toContain("burn-secret")
      const [row] = await rows()
      if (!row) throw new Error("expected notification")
      expect(message).toContain(`/api/notifications/${row.id}/open`)
      const request = new Request(`http://localhost:3000/api/notifications/${row.id}/open`)
      const context = { params: Promise.resolve({ id: row.id }) }
      signInAs(null)
      const signedOut = await openNotification(request, context)
      expect(signedOut.headers.get("location")).toContain("/sign-in?next=")
      signInAs("reader")
      expect((await openNotification(request, context)).status).toBe(404)
      signInAs("owner")
      const response = await openNotification(request, context)
      expect(response.headers.get("location")).toBe("http://localhost:3000/burn-secret")
      expect((await readSharedPaste("burn-secret")).status).toBe("sealed")
      signInAs("reader")
      await unsharePaste("burn-secret", "owner")
      signInAs("owner")
      expect((await openNotification(request, context)).status).toBe(404)
      expect((await readSharedPaste("burn-secret")).status).toBe(
        visibility === "private" ? "missing" : "sealed",
      )
    },
  )

  test("concurrent workers claim one message once", async () => {
    await enable()
    await queueViews()
    const results = await Promise.all([
      deliverNotificationEmails(),
      deliverNotificationEmails(),
      deliverNotificationEmails(),
    ])
    expect(results.reduce((sum, result) => sum + result.sent, 0)).toBe(1)
    expect(sink.messages).toHaveLength(1)
    expect((await rows())[0]).toMatchObject({
      emailStatus: "sent",
      emailAttempts: 1,
      emailClaimToken: null,
    })
  })
  test("one run shares its twenty-message cap across workers and reuses their SMTP connections", async () => {
    await enable()
    process.env.NOTIFICATION_EMAIL_CONCURRENCY = "2"
    for (let index = 0; index < 25; index++) await queueViews(`batch-${index}`)
    expect((await deliverNotificationEmails()).sent).toBe(20)
    expect(sink.messages).toHaveLength(20)
    expect(sink.peakConnections).toBe(2)
    expect(sink.opened).toBe(2)
    expect((await rows()).filter((row) => row.emailStatus === "pending")).toHaveLength(5)
    expect(
      (await rows())
        .filter((row) => row.emailStatus === "sent")
        .every((row) => row.emailAttempts === 1),
    ).toBe(true)
    await Bun.sleep(20)
    expect(sink.connections).toBe(0)
  })
  test("a single configured worker reuses its connection and honors the concurrency limit", async () => {
    await enable()
    process.env.NOTIFICATION_EMAIL_CONCURRENCY = "1"
    for (let index = 0; index < 3; index++) await queueViews(`serial-${index}`)
    expect((await deliverNotificationEmails()).sent).toBe(3)
    expect(sink.peakConnections).toBe(1)
    expect(sink.opened).toBe(1)
  })
  test("temporary SMTP failure persists backoff and succeeds after retry and lease reclaim", async () => {
    await enable()
    await queueViews()
    sink.setMode("reject")
    expect((await deliverNotificationEmails()).retried).toBe(1)
    expect((await rows())[0]).toMatchObject({
      emailStatus: "pending",
      emailAttempts: 1,
      emailClaimToken: null,
    })
    expect((await rows())[0]?.emailNextAttemptAt?.getTime()).toBeGreaterThan(Date.now())
    expect((await deliverNotificationEmails()).retried).toBe(0)
    expect(sink.attempts).toBe(1)
    sink.setMode("accept")
    await makeDue({ emailClaimToken: crypto.randomUUID() })
    expect((await deliverNotificationEmails()).sent).toBe(1)
    expect(sink.messages).toHaveLength(1)
    expect((await rows())[0]?.emailAttempts).toBe(2)
  })
  test("active leases are excluded until their due time", async () => {
    await enable()
    await queueViews()
    await getDb()
      .update(notification)
      .set({
        emailClaimToken: crypto.randomUUID(),
        emailNextAttemptAt: new Date(Date.now() + 90_000),
      })
    expect((await deliverNotificationEmails()).sent).toBe(0)
    expect(sink.messages).toHaveLength(0)
    await makeDue()
    expect((await deliverNotificationEmails()).sent).toBe(1)
  })
  test("fifth failures are terminal and old or exhausted jobs never send", async () => {
    await enable()
    await queueViews()
    sink.setMode("reject")
    await makeDue({ emailAttempts: 4 })
    expect((await deliverNotificationEmails()).failed).toBe(1)
    expect((await rows())[0]).toMatchObject({
      emailStatus: "failed",
      emailAttempts: 5,
      emailNextAttemptAt: null,
    })
    sink.setMode("accept")
    await queueViews("too-old")
    await getDb()
      .update(notification)
      .set({ createdAt: new Date(Date.now() - DAY - 1_000) })
      .where(eq(notification.emailStatus, "pending"))
    expect((await deliverNotificationEmails()).skipped).toBe(1)
    await queueViews("too-many")
    await getDb()
      .update(notification)
      .set({ emailAttempts: 5 })
      .where(eq(notification.emailStatus, "pending"))
    expect((await deliverNotificationEmails()).skipped).toBe(1)
    expect(sink.messages).toHaveLength(0)
  })
  test("opt-out and revoked verification after enqueue suppress delivery", async () => {
    await enable()
    await queueViews()
    await updateNotificationPreference({ kind: "views", channel: "email", enabled: false })
    expect((await deliverNotificationEmails()).skipped).toBe(1)
    await enable()
    await queueViews("unverified")
    await getDb().update(user).set({ emailVerified: false }).where(eq(user.id, "owner"))
    expect((await deliverNotificationEmails()).skipped).toBe(1)
    expect(
      (await updateNotificationPreference({ kind: "views", channel: "email", enabled: true })).ok,
    ).toBe(false)
    expect(sink.attempts).toBe(0)
  })
  test("revoked shares and rescheduled expiry suppress queued mail", async () => {
    await enable("shared")
    await enable("expiring")
    await seedPaste({ slug: "revoked", owner: "reader", visibility: "private" })
    signInAs("reader")
    await sharePaste("revoked", "owner", "view")
    await unsharePaste("revoked", "owner")
    const soon = await seedPaste({
      slug: "rescheduled",
      owner: "owner",
      expiresAt: new Date(Date.now() + 5 * 3_600_000),
    })
    await getDb()
      .update(paste)
      .set({ createdAt: new Date(Date.now() - 3 * DAY) })
      .where(eq(paste.id, soon.id))
    await notifyExpiringPastes()
    await getDb()
      .update(paste)
      .set({ expiresAt: new Date(Date.now() + 9 * 3_600_000) })
      .where(eq(paste.id, soon.id))
    expect((await deliverNotificationEmails()).skipped).toBe(1)
    expect(sink.attempts).toBe(0)
    expect(await rows()).toHaveLength(1)
  })
  test("SMTP is optional and enabling email without it fails", async () => {
    for (const key of envKeys.filter((key) => key.startsWith("SMTP_"))) delete process.env[key]
    expect(
      (await updateNotificationPreference({ kind: "views", channel: "email", enabled: true })).ok,
    ).toBe(false)
    expect(
      await updateNotificationPreference({ kind: "views", channel: "inApp", enabled: false }),
    ).toEqual({ ok: true })
    expect((await deliverNotificationEmails()).sent).toBe(0)
  })
  test("tokens reject tampering, expiry and previous email", async () => {
    const token = createUnsubscribeToken("owner", "owner@example.com", "views")
    expect(verifyUnsubscribeToken(token)?.kind).toBe("views")
    expect(verifyUnsubscribeToken(`${token}x`)).toBeNull()
    expect(verifyUnsubscribeToken(`${token.split(".")[0]}x.${token.split(".")[1]}`)).toBeNull()
    expect(
      verifyUnsubscribeToken(
        createUnsubscribeToken("owner", "owner@example.com", "views", Date.now() - 31 * DAY),
      ),
    ).toBeNull()
    expect(await unsubscribeNotificationEmail("bad.token")).toBe(false)
    await getDb().update(user).set({ email: "new@example.com" }).where(eq(user.id, "owner"))
    expect(await unsubscribeNotificationEmail(token)).toBe(false)
  })
  test("win-back emails follow the sequence once each and name no paste", async () => {
    process.env.WINBACK_EMAIL = "true"
    process.env.WINBACK_REPLY_TO = "founder@example.com"
    const signedUp = new Date(Date.now() - 3 * DAY)
    await getDb().update(user).set({ createdAt: signedUp }).where(eq(user.id, "owner"))
    const { id } = await seedPaste({
      slug: "secret-slug",
      owner: "owner",
      title: "Confidential paste title",
      content: "DO NOT EMAIL THIS BODY",
    })
    await getDb().update(paste).set({ views: 12, createdAt: signedUp }).where(eq(paste.id, id))
    const at = (days: number) => new Date(signedUp.getTime() + days * DAY)

    expect(await deliverWinbackEmails(at(1))).toEqual({ sent: 0, failed: 0 })
    expect(await deliverWinbackEmails(at(3))).toEqual({ sent: 1, failed: 0 })
    expect(await deliverWinbackEmails(at(4))).toEqual({ sent: 0, failed: 0 })
    const first = sink.messages[0] ?? ""
    for (const expected of [
      "Subject: People opened your paste 12 times",
      "Reply-To: founder@example.com",
      "http://localhost:3000/analytics",
      "List-Unsubscribe:",
      "List-Unsubscribe-Post: List-Unsubscribe=One-Click",
      "Content-Type: text/plain",
      "Content-Type: text/html",
    ])
      expect(first).toContain(expected)
    for (const secret of ["Confidential paste title", "DO NOT EMAIL THIS BODY", "secret-slug"])
      expect(first).not.toContain(secret)

    expect(await deliverWinbackEmails(at(8))).toEqual({ sent: 1, failed: 0 })
    expect(sink.messages[1]).toContain("Subject: What did you want to share?")
    expect(await deliverWinbackEmails(at(20))).toEqual({ sent: 0, failed: 0 })
    expect(await deliverWinbackEmails(at(31))).toEqual({ sent: 1, failed: 0 })
    expect(sink.messages[2]).toContain("Subject: Your paste is still online")
    expect(await deliverWinbackEmails(at(90))).toEqual({ sent: 0, failed: 0 })
    expect(
      (await getDb().select().from(winbackEmail)).map((row) => [row.step, row.variant]).sort(),
    ).toEqual([
      ["dormant", "default"],
      ["question", "default"],
      ["views", "default"],
    ])
  })
  test("win-back emails skip returning, unverified and opted-out accounts", async () => {
    const signedUp = new Date(Date.now() - 3 * DAY)
    await getDb().update(user).set({ createdAt: signedUp })
    const { id } = await seedPaste({ slug: "viewed", owner: "owner" })
    await getDb().update(paste).set({ views: 5, createdAt: signedUp }).where(eq(paste.id, id))
    expect((await deliverWinbackEmails()).sent).toBe(0)
    process.env.SNIPTIDE_EDITION = "cloud"
    expect(await updateReminderEmails(false)).toEqual({ ok: true })
    expect((await deliverWinbackEmails()).sent).toBe(0)
    expect(await updateReminderEmails(true)).toEqual({ ok: true })
    await seedPaste({ slug: "came-back", owner: "owner" })
    expect((await deliverWinbackEmails()).sent).toBe(0)
    expect(await deliverWinbackEmails(new Date(Date.now() + 31 * DAY))).toEqual({
      sent: 1,
      failed: 0,
    })
    expect(sink.messages[0]).toContain("To: owner@example.com")
    expect(sink.messages[0]).toContain("Subject: Your 2 pastes are still online")
    expect(sink.messages[0]).not.toContain("Reply-To:")
    expect(sink.messages).toHaveLength(1)
  })
  test("a dormant account with a paste about to expire hears about the date", async () => {
    process.env.WINBACK_EMAIL = "true"
    const now = new Date("2026-12-12T12:00:00Z")
    await getDb()
      .update(user)
      .set({ createdAt: new Date(now.getTime() - 60 * DAY) })
      .where(eq(user.id, "owner"))
    const { id } = await seedPaste({ slug: "soon", owner: "owner" })
    await getDb()
      .update(paste)
      .set({
        createdAt: new Date(now.getTime() - 60 * DAY),
        expiresAt: new Date("2026-12-15T09:00:00Z"),
      })
      .where(eq(paste.id, id))
    expect(await deliverWinbackEmails(now)).toEqual({ sent: 1, failed: 0 })
    expect(sink.messages[0]).toContain("Subject: One of your pastes expires on December 15, 2026")
  })
  test("a failed win-back send is retried on the next run", async () => {
    process.env.WINBACK_EMAIL = "true"
    await getDb()
      .update(user)
      .set({ createdAt: new Date(Date.now() - 40 * DAY) })
      .where(eq(user.id, "owner"))
    sink.setMode("reject")
    expect(await deliverWinbackEmails()).toEqual({ sent: 0, failed: 1 })
    expect(await getDb().select().from(winbackEmail)).toEqual([])
    sink.setMode("accept")
    expect(await deliverWinbackEmails()).toEqual({ sent: 1, failed: 0 })
    expect(sink.messages.at(-1)).toContain("Subject: Your Sniptide account is still here")
  })
  test("the reminder unsubscribe link turns off win-back emails only", async () => {
    const token = createUnsubscribeToken("owner", "owner@example.com", "reminders")
    const url = `http://localhost:3000/api/notifications/unsubscribe?token=${token}`
    signInAs(null)
    expect(await (await GET(new Request(url))).text()).toContain("Stop reminder emails?")
    expect((await POST(new Request(url, { method: "POST" }))).status).toBe(200)
    const preferences = await readPreferences("owner")
    expect(preferences.reminders).toBe(false)
    expect(preferences.notifications.views.email).toBe(true)
  })
  test("GET never mutates and idempotent anonymous POST disables one email kind only", async () => {
    await enable()
    await enable("shared")
    const token = createUnsubscribeToken("owner", "owner@example.com", "views")
    const url = `http://localhost:3000/api/notifications/unsubscribe?token=${token}`
    signInAs(null)
    const response = await GET(new Request(url))
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect((await readPreferences("owner")).notifications.views.email).toBe(true)
    for (let i = 0; i < 2; i++)
      expect((await POST(new Request(url, { method: "POST" }))).status).toBe(200)
    expect((await readPreferences("owner")).notifications).toMatchObject({
      views: { email: false, inApp: true },
      shared: { email: true, inApp: true },
    })
    expect(
      (
        await POST(
          new Request("http://localhost:3000/api/notifications/unsubscribe?token=invalid", {
            method: "POST",
          }),
        )
      ).status,
    ).toBe(400)
  })
  test("concurrent general settings and channel changes preserve unsubscribe", async () => {
    await enable()
    const token = createUnsubscribeToken("owner", "owner@example.com", "views")
    expect(
      await Promise.all([
        unsubscribeNotificationEmail(token),
        updatePreferences({ indentation: "4" }),
        updateNotificationPreference({ kind: "shared", channel: "email", enabled: true }),
        updateNotificationPreference({ kind: "burned", channel: "inApp", enabled: false }),
      ]),
    ).toEqual([true, { ok: true }, { ok: true }, { ok: true }])
    const current = await readPreferences("owner")
    expect(current.indentation).toBe("4")
    expect(current.notifications).toMatchObject({
      views: { email: false },
      shared: { email: true },
      burned: { inApp: false },
    })
  })
  test("a password user verifies their email through real auth and local SMTP", async () => {
    const config = getConfig()
    const smtp = config.smtp
    if (!smtp) throw new Error("missing test SMTP")
    const auth = createAuth({
      db: getDb(),
      secret: config.authSecret ?? "",
      baseURL: config.appUrl,
      rateLimitEnabled: false,
      emailVerification: { sendVerificationEmail: sendEmailVerification },
    })
    const signup = await auth.api.signUpEmail({
      body: {
        name: "Password User",
        email: "password@example.com",
        password: "a-long-password-123",
        username: "passworduser",
      },
    })
    expect(signup.user.emailVerified).toBe(false)
    expect(sink.messages).toHaveLength(0)
    await auth.api.sendVerificationEmail({
      body: { email: "password@example.com", callbackURL: "/settings?tab=notifications" },
    })
    expect(sink.messages).toHaveLength(1)
    for (let attempt = 0; attempt < 2; attempt++)
      await auth.api.sendVerificationEmail({
        body: { email: "password@example.com", callbackURL: "/settings?tab=notifications" },
      })
    await expect(
      auth.api.sendVerificationEmail({
        body: { email: "password@example.com", callbackURL: "/settings?tab=notifications" },
      }),
    ).rejects.toThrow(/wait before/)
    expect(sink.messages).toHaveLength(3)
    const encoded = sink.messages[0] ?? ""
    const message = encoded.replace(/=\r\n/g, "").replace(/=3D/g, "=")
    const link = message.match(/http:\/\/localhost:3000\/api\/auth\/verify-email\?[^\s]+/)?.[0]
    if (!link) throw new Error("missing verification URL")
    const response = await auth.handler(new Request(link))
    expect(response.status).toBe(302)
    const [account] = await getDb()
      .select()
      .from(user)
      .where(eq(user.email, "password@example.com"))
    expect(account?.emailVerified).toBe(true)
    signInAs(account?.id ?? null)
    await enable()
  })
  test("a new account gets one welcome email after its first session", async () => {
    const config = getConfig()
    const auth = createAuth({
      db: getDb(),
      secret: config.authSecret ?? "",
      baseURL: config.appUrl,
      rateLimitEnabled: false,
      sendWelcomeEmail,
    })
    const waitForMessages = async (count: number) => {
      for (let wait = 0; wait < 50 && sink.messages.length < count; wait++) await Bun.sleep(20)
      await Bun.sleep(50)
    }
    await auth.api.signUpEmail({
      body: {
        name: "Newcomer",
        email: "newcomer@example.com",
        password: "a-long-password-123",
        username: "newcomer",
      },
      headers: new Headers({ "accept-language": "de" }),
    })
    await waitForMessages(1)
    expect(sink.messages).toHaveLength(1)
    const message = (sink.messages[0] ?? "").replace(/=\r\n/g, "").replace(/=3D/g, "=")
    expect(message).toContain("To: newcomer@example.com")
    expect(message).toContain("http://localhost:3000/new")
    expect(message).toContain('lang="de"')
    // Later sign-ins send nothing more.
    await auth.api.signInEmail({
      body: { email: "newcomer@example.com", password: "a-long-password-123" },
    })
    await waitForMessages(2)
    expect(sink.messages).toHaveLength(1)
    // Accounts from before the welcome email have no pending flag and never get one.
    await seedUser("existing")
    expect(
      (await getDb().select().from(user).where(eq(user.id, "existing")))[0]?.welcomePending,
    ).toBe(false)
    // WELCOME_EMAIL=false clears the flag without sending.
    process.env.WELCOME_EMAIL = "false"
    await auth.api.signUpEmail({
      body: {
        name: "Quiet",
        email: "quiet@example.com",
        password: "a-long-password-123",
        username: "quietone",
      },
    })
    await waitForMessages(2)
    expect(sink.messages).toHaveLength(1)
    const [quiet] = await getDb().select().from(user).where(eq(user.email, "quiet@example.com"))
    expect(quiet?.welcomePending).toBe(false)
  })
  test("a forgotten password resets through real auth and local SMTP", async () => {
    const config = getConfig()
    const auth = createAuth({
      db: getDb(),
      secret: config.authSecret ?? "",
      baseURL: config.appUrl,
      rateLimitEnabled: false,
      sendResetPassword: sendPasswordReset,
    })
    await auth.api.signUpEmail({
      body: {
        name: "Forgetful",
        email: "forgetful@example.com",
        password: "the-old-password-1",
        username: "forgetful",
      },
    })
    const reset = (email: string) =>
      auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } })
    // The same answer for an address without an account, and no email for it.
    expect(await reset("nobody@example.com")).toEqual(await reset("forgetful@example.com"))
    for (let wait = 0; wait < 50 && sink.messages.length < 1; wait++) await Bun.sleep(20)
    await Bun.sleep(50)
    expect(sink.messages).toHaveLength(1)
    const message = (sink.messages[0] ?? "").replace(/=\r\n/g, "").replace(/=3D/g, "=")
    expect(message).toContain("To: forgetful@example.com")
    const link = message.match(/http:\/\/localhost:3000\/api\/auth\/reset-password\/[^\s]+/)?.[0]
    if (!link) throw new Error("missing reset URL")
    const landing = await auth.handler(new Request(link))
    expect(landing.status).toBe(302)
    const token = new URL(
      landing.headers.get("location") ?? "",
      "http://localhost:3000",
    ).searchParams.get("token")
    if (!token) throw new Error("missing reset token")
    await auth.api.resetPassword({ body: { newPassword: "the-new-password-2", token } })
    await expect(
      auth.api.resetPassword({ body: { newPassword: "a-third-password-3", token } }),
    ).rejects.toThrow()
    await expect(
      auth.api.signInEmail({
        body: { email: "forgetful@example.com", password: "the-old-password-1" },
      }),
    ).rejects.toThrow()
    const signedIn = await auth.api.signInEmail({
      body: { email: "forgetful@example.com", password: "the-new-password-2" },
    })
    expect(signedIn.user.email).toBe("forgetful@example.com")
    // Three links an hour per account; more requests answer the same and send nothing.
    for (let attempt = 0; attempt < 4; attempt++) await reset("forgetful@example.com")
    await Bun.sleep(300)
    expect(sink.messages).toHaveLength(3)
  })
  test("absolute SMTP deadline destroys the socket before lease expiry", async () => {
    await enable()
    await queueViews()
    await queueViews("peer-delivery")
    sink.setMode("stall-first")
    const started = Date.now()
    expect(await deliverNotificationEmails()).toEqual({
      sent: 1,
      skipped: 0,
      retried: 1,
      failed: 0,
    })
    expect(Date.now() - started).toBeGreaterThanOrEqual(29_000)
    expect(Date.now() - started).toBeLessThan(40_000)
    await Bun.sleep(30)
    expect(sink.connections).toBe(0)
    expect((await rows()).find((row) => row.emailStatus === "pending")).toMatchObject({
      emailStatus: "pending",
      emailAttempts: 1,
      emailClaimToken: null,
    })
  }, 45_000)
})

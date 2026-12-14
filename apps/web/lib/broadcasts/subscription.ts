import "server-only"

import { account, broadcastSubscription, user } from "@workspace/db/schema"
import { createResendClient, type ResendClient, syncContact } from "@workspace/email/resend"
import {
  EMAIL_TOPICS,
  type EmailTopic,
  type TopicIds,
  topicSubscriptions,
} from "@workspace/email/topics"
import { and, eq, isNull } from "drizzle-orm"

import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"

let testClient: ResendClient | undefined

export function setResendClientForTests(client: ResendClient | undefined) {
  testClient = client
}

function resendClient() {
  const broadcasts = getConfig().broadcasts
  if (!broadcasts) return undefined
  return testClient ?? createResendClient(broadcasts)
}

export function productEmailKinds(): EmailTopic[] {
  const broadcasts = getConfig().broadcasts
  if (!broadcasts) return []
  return broadcasts.topics ? [...EMAIL_TOPICS] : ["update"]
}

function topicIds(): TopicIds | undefined {
  return getConfig().broadcasts?.topics
}

export async function productEmailTopics(userId: string): Promise<EmailTopic[]> {
  const [row] = await getDb()
    .select({ topics: broadcastSubscription.topics })
    .from(broadcastSubscription)
    .where(eq(broadcastSubscription.userId, userId))
  return row ? EMAIL_TOPICS.filter((topic) => row.topics.includes(topic)) : []
}

export async function hasProductEmails(userId: string) {
  return (await productEmailTopics(userId)).length > 0
}

export type ProductEmailsResult = { ok: true } | { ok: false; error: string }

async function syncTopics(resend: ResendClient, email: string, topics: string[]) {
  const choices = topicSubscriptions(topicIds(), topics)
  if (choices.length) await resend.setTopics(email, choices)
}

export async function setProductEmails(
  userId: string,
  enabled: boolean,
  topic: EmailTopic = "update",
): Promise<ProductEmailsResult> {
  const resend = resendClient()
  if (!resend || !productEmailKinds().includes(topic))
    return { ok: false, error: "Product update emails aren't available on this server." }
  const db = getDb()
  const [account] = await db
    .select({ email: user.email, emailVerified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
  if (!account) return { ok: false, error: "Sign in again to change settings." }
  const [row] = await db
    .select()
    .from(broadcastSubscription)
    .where(eq(broadcastSubscription.userId, userId))
  const current = row?.topics ?? []
  const topics = EMAIL_TOPICS.filter((kind) => (kind === topic ? enabled : current.includes(kind)))
  try {
    if (topics.length > 0) {
      if (!account.emailVerified)
        return { ok: false, error: "Verify your email address before turning on product updates." }
      await resend.subscribe(account.email)
      await syncTopics(resend, account.email, topics)
      if (row && row.email !== account.email) await resend.remove(row.email)
      await db
        .insert(broadcastSubscription)
        .values({ userId, email: account.email, topics, syncedAt: new Date() })
        .onConflictDoUpdate({
          target: broadcastSubscription.userId,
          set: { email: account.email, topics, syncedAt: new Date() },
        })
    } else {
      await resend.unsubscribe(row?.email ?? account.email)
      await db.delete(broadcastSubscription).where(eq(broadcastSubscription.userId, userId))
    }
  } catch (error) {
    console.error("Product update email preference failed", error)
    return { ok: false, error: "Couldn't update product emails. Try again in a minute." }
  }
  return { ok: true }
}

function optInTopics(): EmailTopic[] {
  return productEmailKinds().includes("survey") ? ["update", "survey"] : ["update"]
}

export type ProductEmailOffer = "updates" | "updatesAndSurveys"

export function productEmailOffer(): ProductEmailOffer | null {
  const kinds = productEmailKinds()
  if (kinds.length === 0) return null
  return kinds.includes("survey") ? "updatesAndSurveys" : "updates"
}

export async function optInAtSignUp(created: {
  id: string
  email: string
  emailVerified?: boolean
}) {
  if (!getConfig().broadcasts) return
  await getDb()
    .insert(broadcastSubscription)
    .values({ userId: created.id, email: created.email, topics: optInTopics() })
    .onConflictDoNothing()
  if (created.emailVerified)
    void syncPendingSubscription(created.id).catch((error) =>
      console.error("Syncing the sign-up opt-in to Resend failed", error),
    )
}

export async function offerWelcomeOptIn(userId: string) {
  if (productEmailKinds().length === 0) return false
  const db = getDb()
  const [[subscribed], [credential]] = await Promise.all([
    db
      .select({ userId: broadcastSubscription.userId })
      .from(broadcastSubscription)
      .where(eq(broadcastSubscription.userId, userId))
      .limit(1),
    db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
      .limit(1),
  ])
  return !subscribed && !credential
}

export async function optInAtWelcome(userId: string) {
  if (!(await offerWelcomeOptIn(userId))) return
  const db = getDb()
  const [row] = await db.select({ email: user.email }).from(user).where(eq(user.id, userId))
  if (!row) return
  await db
    .insert(broadcastSubscription)
    .values({ userId, email: row.email, topics: optInTopics() })
    .onConflictDoNothing()
  await syncPendingSubscription(userId).catch((error) =>
    console.error("Syncing the welcome opt-in to Resend failed", error),
  )
}

async function syncPendingSubscription(userId: string) {
  const resend = resendClient()
  if (!resend) return
  const db = getDb()
  const [row] = await db
    .select({
      email: broadcastSubscription.email,
      topics: broadcastSubscription.topics,
      accountEmail: user.email,
      emailVerified: user.emailVerified,
    })
    .from(broadcastSubscription)
    .innerJoin(user, eq(user.id, broadcastSubscription.userId))
    .where(and(eq(broadcastSubscription.userId, userId), isNull(broadcastSubscription.syncedAt)))
  if (!row?.emailVerified || row.email !== row.accountEmail) return
  const outcome = await syncContact(resend, row.email, topicSubscriptions(topicIds(), row.topics))

  if (outcome === "unsubscribed") {
    await db.delete(broadcastSubscription).where(eq(broadcastSubscription.userId, userId))
    return
  }
  await db
    .update(broadcastSubscription)
    .set({ syncedAt: new Date() })
    .where(eq(broadcastSubscription.userId, userId))
}

export async function afterAccountUpdate(changed: { id: string; email: string }) {
  await followEmailChange(changed)
  await syncPendingSubscription(changed.id)
}

export async function followEmailChange(changed: { id: string; email: string }) {
  const resend = resendClient()
  if (!resend) return
  const db = getDb()
  const [row] = await db
    .select()
    .from(broadcastSubscription)
    .where(eq(broadcastSubscription.userId, changed.id))
  if (!row || row.email === changed.email) return

  if (!row.syncedAt) {
    await resend.remove(row.email)
    await db
      .update(broadcastSubscription)
      .set({ email: changed.email })
      .where(eq(broadcastSubscription.userId, changed.id))
    return
  }
  await resend.subscribe(changed.email)
  await syncTopics(resend, changed.email, row.topics)
  await resend.remove(row.email)
  await db
    .update(broadcastSubscription)
    .set({ email: changed.email })
    .where(eq(broadcastSubscription.userId, changed.id))
}

export async function forgetAccount(deleted: { id: string }) {
  const resend = resendClient()
  if (!resend) return
  const [row] = await getDb()
    .select()
    .from(broadcastSubscription)
    .where(eq(broadcastSubscription.userId, deleted.id))
  if (row) await resend.remove(row.email)
}

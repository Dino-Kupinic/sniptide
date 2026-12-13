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

// Tests swap in a fake so they never reach Resend.
export function setResendClientForTests(client: ResendClient | undefined) {
  testClient = client
}

function resendClient() {
  const broadcasts = getConfig().broadcasts
  if (!broadcasts) return undefined
  return testClient ?? createResendClient(broadcasts)
}

// The kinds of email Settings offers: all three with the Resend topics configured, otherwise only
// product updates.
export function productEmailKinds(): EmailTopic[] {
  const broadcasts = getConfig().broadcasts
  if (!broadcasts) return []
  return broadcasts.topics ? [...EMAIL_TOPICS] : ["update"]
}

function topicIds(): TopicIds | undefined {
  return getConfig().broadcasts?.topics
}

// The kinds an account turned on, or none when it isn't subscribed.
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

// Opts the contact in to exactly the chosen kinds. Without configured topics there is only one
// kind, and the segment alone decides who gets it.
async function syncTopics(resend: ResendClient, email: string, topics: string[]) {
  const choices = topicSubscriptions(topicIds(), topics)
  if (choices.length) await resend.setTopics(email, choices)
}

// Turns one kind of email on or off for an account. Turning off the last kind unsubscribes the
// contact. Resend is updated first, so a switch in Settings never says "on" for an address Resend
// doesn't have.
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

// What the opt-in box at sign-up and in the welcome wizard turns on: product updates and surveys
// when the topics are configured, otherwise product updates, the only kind there is. Guides stay
// a choice in Settings.
function optInTopics(): EmailTopic[] {
  return productEmailKinds().includes("survey") ? ["update", "survey"] : ["update"]
}

// Which opt-in box to show, so its label names exactly what ticking it turns on, or null on a
// server that sends no product email.
export type ProductEmailOffer = "updates" | "updatesAndSurveys"

export function productEmailOffer(): ProductEmailOffer | null {
  const kinds = productEmailKinds()
  if (kinds.length === 0) return null
  return kinds.includes("survey") ? "updatesAndSurveys" : "updates"
}

// The box on the sign-up form records the subscription right away with the kinds optInTopics
// names. The address reaches Resend once it is verified: at once for GitHub
// and Google, and after the verification link for email sign-up (see syncPendingSubscription).
// The Resend calls run in the background and log their failures, because an email provider must
// never slow down or stop a sign-up.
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

// GitHub and Google sign-ups never see the sign-up form, so the welcome wizard offers them the same
// box once. Accounts with a password saw it at sign-up, and subscribed accounts already chose.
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

// Records the welcome wizard's box like the sign-up box and sends it to Resend. GitHub and Google
// addresses arrive verified, so the contact goes out at once. A Resend failure is logged and the
// row stays unsynced for the backfill, so the wizard always moves on.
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

// Sends a subscription that hasn't reached Resend yet, once its address is verified. It never
// re-subscribes an address that unsubscribed through Resend's own link (see syncContact).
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
  // The address unsubscribed through Resend's link before, so the subscription follows Resend.
  if (outcome === "unsubscribed") {
    await db.delete(broadcastSubscription).where(eq(broadcastSubscription.userId, userId))
    return
  }
  await db
    .update(broadcastSubscription)
    .set({ syncedAt: new Date() })
    .where(eq(broadcastSubscription.userId, userId))
}

// After an email change the contact moves to the new address, so updates follow the account and
// the old address stops getting them. After an email verification a waiting sign-up opt-in goes
// out.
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
  // A subscription that hasn't reached the segment yet is sent from the new address afterwards
  // (see afterAccountUpdate). An older contact at the previous address, if Resend has one, goes.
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

// A deleted account's contact is deleted at Resend too. The row goes with the user.
export async function forgetAccount(deleted: { id: string }) {
  const resend = resendClient()
  if (!resend) return
  const [row] = await getDb()
    .select()
    .from(broadcastSubscription)
    .where(eq(broadcastSubscription.userId, deleted.id))
  if (row) await resend.remove(row.email)
}

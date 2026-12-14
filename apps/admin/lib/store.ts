import "server-only"

import { randomUUID } from "node:crypto"

import { broadcast, broadcastSubscription } from "@workspace/db/schema"
import { createResendClient, type ResendClient, ResendError } from "@workspace/email/resend"
import { and, arrayContains, count, desc, eq, isNull } from "drizzle-orm"

import {
  type BroadcastContent,
  type EmailDetails,
  FALLBACKS,
  monthLabel,
  renderBroadcastEmail,
  safeUrl,
} from "./compose"
import { getConfig } from "./config"
import { getDb } from "./db"
import { type EmailKind, isEmailKind } from "./kinds"

let testClient: ResendClient | undefined

export function setResendClientForTests(client: ResendClient | undefined) {
  testClient = client
}

export function resendClient() {
  return testClient ?? createResendClient(getConfig().resend)
}

export type BroadcastRow = typeof broadcast.$inferSelect

export type BroadcastError =
  | "notFound"
  | "alreadySent"
  | "noSubject"
  | "noBody"
  | "noUrl"
  | "noOperator"
  | "testFailed"
  | "sendFailed"
  | "noSubscribers"
  | "signedOut"

export type BroadcastResult = { ok: true } | { ok: false; error: BroadcastError }

const LIMITS = { subject: 200, preview: 300, label: 60, imageUrl: 2000, body: 50_000 }
const DETAIL_LIMITS = { heading: 120, url: 2000, buttonLabel: 40, question: 200 }

export async function listBroadcasts() {
  return getDb().select().from(broadcast).orderBy(desc(broadcast.updatedAt)).limit(200)
}

export async function getBroadcast(id: string) {
  const [row] = await getDb().select().from(broadcast).where(eq(broadcast.id, id))
  return row
}

function emptySegment(error: unknown) {
  return error instanceof ResendError && error.status === 422 && /no contacts/i.test(error.message)
}

export async function subscriberCount(kind?: EmailKind) {
  const [row] = await getDb()
    .select({ value: count() })
    .from(broadcastSubscription)
    .where(kind ? arrayContains(broadcastSubscription.topics, [kind]) : undefined)
  return row?.value ?? 0
}

function starter(kind: EmailKind, now: Date) {
  switch (kind) {
    case "survey":
      return { details: { heading: FALLBACKS.surveyHeading, buttonLabel: FALLBACKS.surveyButton } }
    case "guide":
      return { label: FALLBACKS.guideLabel, details: { buttonLabel: FALLBACKS.guideButton } }
    default:
      return { label: monthLabel(now) }
  }
}

export async function createDraft(kind: EmailKind = "update", now = new Date()) {
  const id = randomUUID()
  await getDb()
    .insert(broadcast)
    .values({ id, kind, ...starter(kind, now) })
  return id
}

export function cleanDetails(input: unknown): EmailDetails {
  const source = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const clean: EmailDetails = {}
  for (const key of ["heading", "url", "buttonLabel", "question"] as const) {
    const value = source[key]
    if (typeof value === "string") clean[key] = value.slice(0, DETAIL_LIMITS[key])
  }
  const minutes = Number(source.minutes)
  if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 120) clean.minutes = minutes
  return clean
}

export function rowContent(row: BroadcastRow): BroadcastContent {
  return {
    kind: isEmailKind(row.kind) ? row.kind : "update",
    subject: row.subject,
    preview: row.preview,
    label: row.label,
    imageUrl: row.imageUrl,
    body: row.body,
    details: cleanDetails(row.details),
  }
}

export function cleanContent(
  input: Partial<BroadcastContent>,
): Partial<Omit<BroadcastContent, "kind">> {
  const clean: Partial<Omit<BroadcastContent, "kind">> = {}
  for (const key of ["subject", "preview", "label", "body"] as const)
    if (typeof input[key] === "string") clean[key] = input[key].slice(0, LIMITS[key])
  if (input.imageUrl === null || typeof input.imageUrl === "string")
    clean.imageUrl = input.imageUrl?.trim().slice(0, LIMITS.imageUrl) || null
  if (input.details !== undefined) clean.details = cleanDetails(input.details)
  return clean
}

export async function saveDraft(id: string, input: Partial<BroadcastContent>) {
  const updated = await getDb()
    .update(broadcast)
    .set({ ...cleanContent(input), updatedAt: new Date() })
    .where(and(eq(broadcast.id, id), isNull(broadcast.sentAt)))
    .returning({ id: broadcast.id })
  return updated.length > 0
}

export async function deleteDraft(id: string) {
  const deleted = await getDb()
    .delete(broadcast)
    .where(and(eq(broadcast.id, id), isNull(broadcast.sentAt)))
    .returning({ id: broadcast.id })
  return deleted.length > 0
}

function emailOptions(date: Date) {
  const config = getConfig()
  return { date, appUrl: config.appUrl, operator: config.operator }
}

function missing(content: BroadcastContent): BroadcastError | null {
  if (!content.subject.trim()) return "noSubject"
  if (!content.body.trim()) return "noBody"

  if (content.kind === "survey" && !safeUrl(content.details.url)) return "noUrl"
  return null
}

export async function sendTest(id: string): Promise<BroadcastResult> {
  const resend = resendClient()
  const { from, testTo: to } = getConfig()
  const row = await getBroadcast(id)
  if (!row) return { ok: false, error: "notFound" }
  const content = rowContent(row)
  const problem = missing(content)
  if (problem) return { ok: false, error: problem }
  try {
    const email = await renderBroadcastEmail({ content, ...emailOptions(new Date()) })
    await resend.sendEmail({ from, to, ...email, subject: `[Test] ${email.subject}` })
  } catch (error) {
    console.error("Test email failed", error)
    return { ok: false, error: "testFailed" }
  }
  return { ok: true }
}

export async function sendToSubscribers(id: string): Promise<BroadcastResult> {
  const resend = resendClient()
  const config = getConfig()
  const from = config.from

  if (!config.operator) return { ok: false, error: "noOperator" }
  const row = await getBroadcast(id)
  if (!row) return { ok: false, error: "notFound" }
  if (row.sentAt) return { ok: false, error: "alreadySent" }
  const problem = missing(rowContent(row))
  if (problem) return { ok: false, error: problem }

  try {
    if (!(await resend.segmentHasContacts())) return { ok: false, error: "noSubscribers" }
  } catch (error) {
    console.error("Checking the Resend segment failed", error)
    return { ok: false, error: "sendFailed" }
  }
  const db = getDb()
  const sentAt = new Date()
  const [claimed] = await db
    .update(broadcast)
    .set({ sentAt })
    .where(and(eq(broadcast.id, id), isNull(broadcast.sentAt)))
    .returning()
  if (!claimed) return { ok: false, error: "alreadySent" }
  const content = rowContent(claimed)
  const recipients = await subscriberCount(content.kind)
  let providerId: string
  try {
    const email = await renderBroadcastEmail({ content, ...emailOptions(sentAt) })
    providerId = await resend.createBroadcast({
      name: claimed.subject,
      from,
      topicId: config.topics[content.kind],
      ...email,
    })
    await resend.sendBroadcast(providerId)
  } catch (error) {
    console.error("Broadcast failed", error)
    await db.update(broadcast).set({ sentAt: null }).where(eq(broadcast.id, id))
    return { ok: false, error: emptySegment(error) ? "noSubscribers" : "sendFailed" }
  }

  await db
    .update(broadcast)
    .set({ providerId, recipients })
    .where(eq(broadcast.id, id))
    .catch((error: unknown) => console.error("Recording a sent broadcast failed", error))
  return { ok: true }
}

export async function previewHtml(content: Partial<BroadcastContent>) {
  const clean = cleanContent(content)
  const { html } = await renderBroadcastEmail({
    content: {
      kind: isEmailKind(content.kind) ? content.kind : "update",
      details: clean.details ?? {},
      subject: clean.subject ?? "",
      preview: clean.preview ?? "",
      label: clean.label ?? "",
      imageUrl: clean.imageUrl ?? null,
      body: clean.body ?? "",
    },
    ...emailOptions(new Date()),
  })
  return html
}

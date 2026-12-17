"use server"

import { apiToken, oauthClient, onboarding } from "@workspace/db/schema"
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm"

import { getSession } from "@/lib/auth"
import { optInAtWelcome } from "@/lib/broadcasts/subscription"
import { getDb } from "@/lib/db"
import { actionError } from "@/lib/i18n/action-errors"
import {
  type AgentClient,
  agentClientFromName,
  isSignupSourceAnswer,
  isUseCase,
  type PasteDefaults,
  pasteDefaultsOf,
  preferencesForUseCase,
} from "@/lib/onboarding"
import { EXPIRIES, VISIBILITIES } from "@/lib/pastes/types"
import { changePreferences } from "@/lib/preference-store"

type Result = { ok: true } | { ok: false; error: string }
type UseCaseResult = { ok: true; defaults: PasteDefaults | null } | { ok: false; error: string }

export async function saveSignupSource(answer: string): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInSettings") }
  if (!isSignupSourceAnswer(answer)) return { ok: false, error: await actionError("saveFailed") }

  try {
    await getDb()
      .insert(onboarding)
      .values({ userId: session.user.id, source: answer })
      .onConflictDoNothing()
  } catch {
    return { ok: false, error: await actionError("saveFailed") }
  }
  return { ok: true }
}

export async function saveUseCase(answer: string): Promise<UseCaseResult> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInSettings") }
  if (!isUseCase(answer)) return { ok: false, error: await actionError("saveFailed") }
  const userId = session.user.id

  try {
    const db = getDb()
    const [previous] = await db
      .select({ useCase: onboarding.useCase })
      .from(onboarding)
      .where(eq(onboarding.userId, userId))
    await db
      .insert(onboarding)
      .values({ userId, source: "skipped", useCase: answer })
      .onConflictDoUpdate({ target: onboarding.userId, set: { useCase: sql`excluded.use_case` } })
    const before = isUseCase(previous?.useCase) ? previous.useCase : null
    let defaults: PasteDefaults | null = null
    await changePreferences(userId, (current) => {
      const next = preferencesForUseCase(current, before, answer)
      defaults = pasteDefaultsOf(next)
      return next
    })
    return { ok: true, defaults }
  } catch {
    return { ok: false, error: await actionError("saveFailed") }
  }
}

export async function savePasteDefaults(visibility: string, expiry: string): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInSettings") }
  const knownVisibility = VISIBILITIES.find((value) => value === visibility)
  const knownExpiry = EXPIRIES.find((value) => value === expiry)
  if (!knownVisibility || !knownExpiry) return { ok: false, error: await actionError("saveFailed") }

  try {
    await changePreferences(session.user.id, (current) => ({
      ...current,
      defaultVisibility: knownVisibility,
      defaultExpiry: knownExpiry,
    }))
  } catch {
    return { ok: false, error: await actionError("saveFailed") }
  }
  return { ok: true }
}

export async function markTourSeen(): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInSettings") }

  try {
    await getDb()
      .update(onboarding)
      .set({ tourSeenAt: new Date() })
      .where(and(eq(onboarding.userId, session.user.id), isNull(onboarding.tourSeenAt)))
  } catch {
    return { ok: false, error: await actionError("saveFailed") }
  }
  return { ok: true }
}

export async function getAgentConnection(): Promise<{ client: AgentClient } | null> {
  const session = await getSession()
  if (!session) return null
  const [row] = await getDb()
    .select({ name: oauthClient.name })
    .from(apiToken)
    .innerJoin(oauthClient, eq(apiToken.clientId, oauthClient.id))
    .where(and(eq(apiToken.ownerId, session.user.id), isNotNull(apiToken.clientId)))
    .orderBy(desc(apiToken.createdAt))
    .limit(1)
  return row ? { client: agentClientFromName(row.name) } : null
}

export async function optInToProductEmails(): Promise<Result> {
  const session = await getSession()
  if (!session) return { ok: false, error: await actionError("signInSettings") }
  try {
    await optInAtWelcome(session.user.id)
  } catch (error) {
    console.error("Product email opt-in in the welcome wizard failed", error)
    return { ok: false, error: await actionError("saveFailed") }
  }
  return { ok: true }
}

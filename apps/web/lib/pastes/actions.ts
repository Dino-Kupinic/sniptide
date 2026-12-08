"use server"

import { z } from "zod"
import { collectionExists } from "@/lib/collections/store"
import { actionError, translateActionError } from "@/lib/i18n/action-errors"
import { revalidateWorkspace } from "@/lib/live/changes"
import {
  type ActionOutcome,
  applyShareAccess,
  assertSignedIn,
  checkedPayload,
  forEachSlug,
  type ImportPreview,
  type ImportPreviewResult,
  type importSchema,
  invitesSchema,
  mapPasteMutationError,
  parseSaveInput,
  rememberDefaultsBestEffort,
  restoreBulk,
  runImportPaste,
  runPreviewImport,
  type SavePasteInput,
  type SavePasteResult,
  type ShareResult,
  sharesOf,
  sharingSchema,
  signedInUser,
  withRevalidate,
} from "./action-helpers"
import { limited, limits } from "./limits"
import { pasteSchema } from "./schema"
import * as shares from "./shares"
import * as store from "./store"
import {
  ACCESSES,
  type Access,
  type ShareInvite,
  type SharePerson,
  VISIBILITIES,
  type Visibility,
} from "./types"

export type {
  ActionOutcome,
  ImportPreview,
  ImportPreviewResult,
  SavePasteInput,
  SavePasteResult,
  ShareResult,
}

export type AutosavePasteResult =
  | { ok: true; slug: string; version: number; expiresAt: number | null; hasPassword: boolean }
  | { ok: false; error: string }
  | { ok: false; conflict: true; version: number; slug: string }

export type FindPersonResult =
  | { ok: true; person: Omit<SharePerson, "access" | "sharedAt"> }
  | { ok: false; error: string }

export async function savePaste(
  input: SavePasteInput,
  editing?: string,
  invites: ShareInvite[] = [],
): Promise<SavePasteResult> {
  const viewer = await signedInUser()
  const parsed = await parseSaveInput(input, !editing)
  if (!parsed.ok) return parsed
  const tooOften = await limited(editing ? limits.edit(viewer.id) : limits.create(viewer.id))
  if (tooOften) return { ok: false, error: await translateActionError(tooOften) }
  const checked = await checkedPayload(parsed.data, viewer.username, editing)
  if (!checked.ok) return checked
  try {
    const paste = editing
      ? await store.updatePaste(editing, checked.payload, "Edited")
      : await store.createPaste(checked.payload, invitesSchema.parse(invites))
    if (!paste) return { ok: false, error: await actionError("pasteMissing") }
    if ("conflict" in paste) return { ok: false, error: await actionError("pasteConflict") }
    if (!editing) {
      await rememberDefaultsBestEffort(viewer.id, parsed.data.visibility, parsed.data.expiry)
    }
    await revalidateWorkspace(viewer.id)
    return { ok: true, slug: paste.slug }
  } catch (error) {
    const mapped = await mapPasteMutationError(error)
    if (mapped) return mapped
    throw error
  }
}

export async function autosavePaste(
  editing: string,
  input: SavePasteInput,
  expectedVersion: number,
): Promise<AutosavePasteResult> {
  const viewer = await signedInUser()
  const parsed = await parseSaveInput(input, true)
  if (!parsed.ok) return parsed
  const tooOften = await limited(limits.autosave(viewer.id))
  if (tooOften) return { ok: false, error: await translateActionError(tooOften) }
  const checked = await checkedPayload(parsed.data, viewer.username, editing)
  if (!checked.ok) return checked
  try {
    const result = await store.updatePaste(editing, checked.payload, "Edited", {
      expectedVersion,
      batchRevision: true,
    })
    if (!result) return { ok: false, error: await actionError("pasteMissing") }
    if ("conflict" in result) {
      return { ok: false, conflict: true, version: result.version, slug: result.slug }
    }
    if (result.slug === editing) await revalidateWorkspace(viewer.id)
    return { ok: true, ...result }
  } catch (error) {
    const mapped = await mapPasteMutationError(error)
    if (mapped) return mapped
    throw error
  }
}

export async function finishEditing(editing: string): Promise<void> {
  const user = await assertSignedIn()
  if (await limited(limits.autosave(user))) return
  await store.sealRevision(editing, "Edited")
}

export async function restoreRevision(slug: string, revisionId: number) {
  const user = await assertSignedIn()
  if (!Number.isSafeInteger(revisionId)) {
    return { ok: false as const, error: await actionError("pickVersion") }
  }
  const tooOften = await limited(limits.edit(user))
  if (tooOften) return { ok: false as const, error: await translateActionError(tooOften) }
  const result = await store.restoreRevision(slug, revisionId)
  if (result.ok) await revalidateWorkspace(user)
  return result.ok ? result : { ...result, error: await translateActionError(result.error) }
}

export async function checkSlug(slug: string, except?: string) {
  const viewer = await signedInUser()
  if (await limited(limits.slugCheck(viewer.id))) return false
  return store.isSlugAvailable(slug, viewer.username, except)
}

export async function updateSharing(slug: string, input: z.input<typeof sharingSchema>) {
  await withRevalidate(() => store.updateSharing(slug, sharingSchema.parse(input)))
}

export async function findPerson(identifier: string): Promise<FindPersonResult> {
  const user = await assertSignedIn()
  const text = z.string().trim().min(1).max(320).safeParse(identifier)
  if (!text.success) return { ok: false, error: await actionError("personIdentifier") }
  const tooOften = await limited(limits.personLookup(user))
  if (tooOften) return { ok: false, error: await translateActionError(tooOften) }
  const found = await shares.findPerson(text.data)
  if (found.status === "self") return { ok: false, error: await actionError("personSelf") }
  if (found.status === "missing") return { ok: false, error: await actionError("personMissing") }
  return { ok: true, person: found.person }
}

export async function invitePerson(
  slug: string,
  identifier: string,
  access: Access,
): Promise<ShareResult> {
  const found = await findPerson(identifier)
  if (!found.ok) return found
  return setShareAccess(slug, found.person.id, access)
}

export async function setShareAccess(
  slug: string,
  userId: string,
  access: Access,
): Promise<ShareResult> {
  const user = await assertSignedIn()
  const parsed = z.enum(ACCESSES).safeParse(access)
  if (!parsed.success) return { ok: false, error: await actionError("pickAccess") }
  return applyShareAccess({ user, slug, userId, access: parsed.data })
}

export async function removeShare(slug: string, userId: string): Promise<ShareResult> {
  const user = await assertSignedIn()
  await shares.unsharePaste(slug, userId)
  await revalidateWorkspace(user, userId)
  return sharesOf(slug)
}

export async function restoreRemovedShare(
  slug: string,
  userId: string,
  access: Access,
  sharedAt: number,
): Promise<ShareResult> {
  const user = await assertSignedIn()
  const parsed = z
    .object({ access: z.enum(ACCESSES), sharedAt: z.number().int().positive() })
    .safeParse({ access, sharedAt })
  if (!parsed.success) return { ok: false, error: await actionError("shareRestore") }
  return applyShareAccess({
    user,
    slug,
    userId,
    access: parsed.data.access,
    sharedAt: new Date(Math.min(parsed.data.sharedAt, Date.now())),
  })
}

export async function leaveShare(slug: string) {
  await withRevalidate(() => shares.leaveShare(slug))
}

export async function restoreShare(slug: string): Promise<ActionOutcome> {
  const user = await assertSignedIn()
  if (!(await shares.restoreShare(slug))) {
    return { ok: false, error: await actionError("shareRevoked") }
  }
  await revalidateWorkspace(user)
  return { ok: true }
}

export async function setStarred(slug: string, starred: boolean) {
  await withRevalidate(() => store.setStarred(slug, starred))
}

export async function renamePaste(slug: string, title: string) {
  const user = await assertSignedIn()
  const parsed = pasteSchema.shape.title.safeParse(title)
  if (!parsed.success) {
    return {
      ok: false as const,
      error: await translateActionError(parsed.error.issues[0]?.message ?? "Check the title."),
    }
  }
  await store.renamePaste(slug, parsed.data)
  await revalidateWorkspace(user)
  return { ok: true as const }
}

export async function setPasteCollection(slug: string, collection: string | null) {
  const user = await assertSignedIn()
  if (collection !== null && !(await collectionExists(collection))) {
    return { ok: false as const, error: await actionError("collectionMissing") }
  }
  try {
    await store.setPasteCollection(slug, collection)
  } catch (error) {
    const mapped = await mapPasteMutationError(error)
    if (mapped) return mapped
    throw error
  }
  await revalidateWorkspace(user)
  return { ok: true as const }
}

export async function trashPaste(slug: string) {
  await withRevalidate(() => store.trashPaste(slug))
}

export async function restorePaste(slug: string): Promise<ActionOutcome> {
  const user = await assertSignedIn()
  const restored = await store.restorePaste(slug)
  await revalidateWorkspace(user)
  return restored ? { ok: true } : { ok: false, error: await actionError("pasteGone") }
}

export async function deleteForever(slug: string) {
  await withRevalidate(() => store.deleteForever(slug))
}

export async function emptyTrash() {
  await withRevalidate(() => store.emptyTrash())
}

export async function previewImport(provider: string, input: string): Promise<ImportPreviewResult> {
  return runPreviewImport(provider, input)
}

export async function importPaste(input: z.input<typeof importSchema>): Promise<SavePasteResult> {
  return runImportPaste(input)
}

export async function loadComparisonRevisions(slug: string) {
  if (typeof slug !== "string" || slug.length > 200) return null
  return store.getComparisonRevisions(slug)
}

export async function trashPastes(slugs: string[]) {
  await forEachSlug(slugs, store.trashPaste)
}

export async function restorePastes(slugs: string[]): Promise<ActionOutcome> {
  return restoreBulk(slugs, store.restorePaste, "pasteGone")
}

export async function deletePastesForever(slugs: string[]) {
  await forEachSlug(slugs, store.deleteForever)
}

export async function setPastesStarred(slugs: string[], starred: boolean) {
  await forEachSlug(slugs, (slug) => store.setStarred(slug, starred))
}

export async function setPastesCollection(slugs: string[], collection: string | null) {
  await assertSignedIn()
  if (collection !== null && !(await collectionExists(collection))) {
    return { ok: false as const, error: await actionError("collectionMissing") }
  }
  try {
    await forEachSlug(slugs, (slug) => store.setPasteCollection(slug, collection))
  } catch (error) {
    const mapped = await mapPasteMutationError(error)
    if (mapped) return mapped
    throw error
  }
  return { ok: true as const }
}

export async function setPastesVisibility(slugs: string[], visibility: Visibility) {
  const parsed = z.enum(VISIBILITIES).parse(visibility)
  await forEachSlug(slugs, (slug) => store.updateSharing(slug, { visibility: parsed }))
}

export async function leaveShares(slugs: string[]) {
  await forEachSlug(slugs, shares.leaveShare)
}

export async function restoreShares(slugs: string[]): Promise<ActionOutcome> {
  return restoreBulk(slugs, shares.restoreShare, "shareRevoked")
}

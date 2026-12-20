import "server-only"

import { z } from "zod"

import { getSession } from "@/lib/auth"
import { collectionExists } from "@/lib/collections/store"
import { getConfig } from "@/lib/config"
import { formatLimit } from "@/lib/format"
import { actionError, translateActionError } from "@/lib/i18n/action-errors"
import { fetchImport, importSource, importTitle, readImportFiles } from "@/lib/integrations/imports"
import type { ImportOwner } from "@/lib/integrations/types"
import { revalidateWorkspace } from "@/lib/live/changes"
import { changePreferences, readPreferences } from "@/lib/preference-store"
import { getSiteOrigin } from "@/lib/site"

import { detectLanguage } from "./languages"
import { limited, limits } from "./limits"
import { passwordIntent } from "./password-intent"
import { pasteSchema } from "./schema"
import * as shares from "./shares"
import { hasSensitiveContent, suggestedVisibility } from "./smart-defaults"
import * as store from "./store"
import {
  type Access,
  ACCESSES,
  EXPIRIES,
  type Expiry,
  MARKDOWN_VIEWS,
  type SharePerson,
  VISIBILITIES,
  type Visibility,
} from "./types"

export type ActionOutcome = { ok: true } | { ok: false; error: string }
export type SavePasteInput = z.input<typeof pasteSchema>
export type SavePasteResult = { ok: true; slug: string } | { ok: false; error: string }
export type ShareResult = { ok: true; people: SharePerson[] } | { ok: false; error: string }

export type ImportPreview = {
  id: string
  owner: ImportOwner | null
  title: string
  limitBytes: number
  limitLabel: string
  defaults: { visibility: Visibility; expiry: Expiry }
  files: { name: string; size: number; skipped: string | null; sensitive: boolean }[]
}
export type ImportPreviewResult = { ok: true; item: ImportPreview } | { ok: false; error: string }

export const invitesSchema = z
  .array(z.object({ userId: z.string().min(1).max(100), access: z.enum(ACCESSES) }))
  .max(50, "Invite up to 50 people at once.")

export const sharingSchema = z.object({
  visibility: z.enum(VISIBILITIES).optional(),
  expiry: z.enum(EXPIRIES).optional(),
  password: z.string().min(1).max(200).nullable().optional(),
  burnAfterRead: z.boolean().optional(),
  allowRaw: z.boolean().optional(),
  markdownView: z.enum(MARKDOWN_VIEWS).optional(),
})

export const importSchema = z.object({
  provider: z.string(),
  id: z.string().max(200),
  visibility: z.enum(VISIBILITIES).optional(),
  expiry: z.enum(EXPIRIES).optional(),
  files: z
    .array(z.string())
    .min(1, "Pick at least one file.")
    .max(10, "A paste can hold up to 10 files."),
})

const slugsSchema = z.array(z.string().min(1).max(100)).min(1).max(100)

export async function signedInUser() {
  const session = await getSession()
  if (!session) throw new Error(await actionError("signInPastes"))
  return session.user
}

export async function assertSignedIn() {
  return (await signedInUser()).id
}

export async function rememberDefaultsBestEffort(
  userId: string,
  visibility: Visibility,
  expiry: Expiry | "keep",
) {
  if (expiry === "keep") return
  await changePreferences(userId, (current) => ({
    ...current,
    defaultVisibility: visibility,
    defaultExpiry: expiry,
  })).catch(() => false)
}

export async function parseSaveInput(input: SavePasteInput, allowEncryption: boolean) {
  const parsed = pasteSchema.safeParse(input)
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Check the paste and try again."
    const limit = input.encryption ? /^Pastes are limited to (.+)\.$/.exec(message)?.[1] : undefined
    return {
      ok: false as const,
      error: limit
        ? await actionError("encryptedPasteSize", { limit })
        : await translateActionError(message),
    }
  }
  if (!allowEncryption && parsed.data.encryption) {
    return { ok: false as const, error: await actionError("pasteMissing") }
  }
  return { ok: true as const, data: parsed.data }
}

export async function checkedPayload(
  data: z.output<typeof pasteSchema>,
  handle: string | null | undefined,
  editing?: string,
) {
  if (data.slug && data.slug !== editing && !handle) {
    return { ok: false as const, error: await actionError("handleRequired") }
  }
  if (data.slug && !(await store.isSlugAvailable(data.slug, handle, editing))) {
    return {
      ok: false as const,
      error: await actionError("slugTaken", {
        link: `${(await getSiteOrigin()).host}/${data.slug}`,
      }),
    }
  }
  if (data.collection !== null && !(await collectionExists(data.collection))) {
    return { ok: false as const, error: await actionError("collectionMissing") }
  }
  const current = editing ? await store.getPaste(editing) : null
  if (passwordIntent(data.password).kind === "keep" && !current?.password) {
    return { ok: false as const, error: await actionError("passwordRequired") }
  }
  return {
    ok: true as const,
    payload: {
      ...data,
      files: data.files.map((file) => ({ ...file, language: detectLanguage(file.name).id })),
    },
  }
}

export async function mapPasteMutationError(
  error: unknown,
): Promise<{ ok: false; error: string } | null> {
  if (error instanceof store.PasteCollectionError) {
    return { ok: false, error: await actionError("collectionMissing") }
  }
  if (error instanceof store.PasteBudgetError) {
    return { ok: false, error: await translateActionError(error.message) }
  }
  return null
}

export async function sharesOf(slug: string): Promise<ShareResult> {
  const people = await shares.listPasteShares(slug)
  return people ? { ok: true, people } : { ok: false, error: await actionError("pasteMissing") }
}

export async function applyShareAccess(options: {
  user: string
  slug: string
  userId: string
  access: Access
  sharedAt?: Date
}): Promise<ShareResult> {
  const outcome = await shares.sharePaste(
    options.slug,
    options.userId,
    options.access,
    options.sharedAt,
  )
  if (outcome.status !== "ok") {
    return {
      ok: false,
      error: await actionError(outcome.status === "expired" ? "shareExpired" : "shareMissing"),
    }
  }
  await revalidateWorkspace(options.user, options.userId)
  return sharesOf(options.slug)
}

export async function withRevalidate(run: () => Promise<unknown>) {
  const user = await assertSignedIn()
  await run()
  await revalidateWorkspace(user)
}

export async function forEachSlug(slugs: string[], run: (slug: string) => Promise<unknown>) {
  await withRevalidate(async () => {
    for (const slug of slugsSchema.parse([...new Set(slugs)])) await run(slug)
  })
}

export async function restoreBulk(
  slugs: string[],
  restoreOne: (slug: string) => Promise<boolean>,
  emptyError: "pasteGone" | "shareRevoked",
): Promise<ActionOutcome> {
  let restored = 0
  await forEachSlug(slugs, async (slug) => {
    if (await restoreOne(slug)) restored += 1
  })
  return restored > 0 ? { ok: true } : { ok: false, error: await actionError(emptyError) }
}

export async function runPreviewImport(
  provider: string,
  input: string,
): Promise<ImportPreviewResult> {
  const user = await assertSignedIn()
  const source = importSource(provider)
  const id = source?.parseId(input)
  if (!source || !id) return { ok: false, error: await actionError("gistLink") }
  const tooOften = await limited(limits.gist(user))
  if (tooOften) return { ok: false, error: await translateActionError(tooOften) }
  const result = await fetchImport(provider, user, id)
  if (!result.ok) return { ok: false, error: await translateActionError(result.error) }
  const { maxPasteBytes } = getConfig()
  const { item } = result
  const preferences = await readPreferences(user)
  return {
    ok: true,
    item: {
      id: item.id,
      owner: item.owner,
      title: importTitle(source, item, item.files[0]?.name),
      limitBytes: maxPasteBytes,
      limitLabel: formatLimit(maxPasteBytes),
      defaults: { visibility: preferences.defaultVisibility, expiry: preferences.defaultExpiry },
      files: await Promise.all(
        item.files.map(async ({ name, size, skipped, content }) => ({
          name,
          size,
          skipped: skipped ? await translateActionError(skipped) : null,
          sensitive: content === null || hasSensitiveContent([{ name, content }]),
        })),
      ),
    },
  }
}

async function parseImportChoice(input: z.input<typeof importSchema>) {
  const choice = importSchema.safeParse(input)
  const source = choice.success ? importSource(choice.data.provider) : null
  const id = choice.success ? source?.parseId(choice.data.id) : null
  if (!choice.success || !source || !id) {
    return {
      ok: false as const,
      error: await translateActionError(
        choice.error?.issues[0]?.message ?? "Check the import and try again.",
      ),
    }
  }
  return { ok: true as const, data: choice.data, source, id }
}

export async function runImportPaste(
  input: z.input<typeof importSchema>,
): Promise<SavePasteResult> {
  const user = await assertSignedIn()
  const chosen = await parseImportChoice(input)
  if (!chosen.ok) return chosen
  const tooOften = await limited(limits.create(user))
  if (tooOften) return { ok: false, error: await translateActionError(tooOften) }
  const result = await fetchImport(chosen.data.provider, user, chosen.id)
  if (!result.ok) return { ok: false, error: await translateActionError(result.error) }
  const read = await readImportFiles(result.item, chosen.data.files)
  if (!read.ok) return { ok: false, error: await translateActionError(read.error) }
  const preferences = await readPreferences(user)
  const hasNullContent = result.item.files.some(
    (file) => chosen.data.files.includes(file.name) && file.content === null,
  )
  const visibility = hasNullContent
    ? "private"
    : suggestedVisibility(read.files, chosen.data.visibility ?? preferences.defaultVisibility)
  const parsed = pasteSchema.safeParse({
    title: importTitle(chosen.source, result.item, read.files[0]?.name),
    description: chosen.source.describe(result.item),
    files: read.files,
    visibility,
    expiry: chosen.data.expiry ?? preferences.defaultExpiry,
    slug: "",
    collection: null,
    password: null,
    burnAfterRead: false,
  } satisfies SavePasteInput)
  if (!parsed.success) {
    return {
      ok: false,
      error: await translateActionError(
        parsed.error.issues[0]?.message ?? "That gist couldn't be imported.",
      ),
    }
  }
  try {
    const paste = await store.createPaste({
      ...parsed.data,
      files: parsed.data.files.map((file) => ({ ...file, language: detectLanguage(file.name).id })),
    })
    await rememberDefaultsBestEffort(user, parsed.data.visibility, parsed.data.expiry)
    await revalidateWorkspace(user)
    return { ok: true, slug: paste.slug }
  } catch (error) {
    const mapped = await mapPasteMutationError(error)
    if (mapped) return mapped
    throw error
  }
}

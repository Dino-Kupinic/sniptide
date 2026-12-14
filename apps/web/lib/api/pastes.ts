import "server-only"

import {
  apiCaptureSchema as captureSchema,
  type ApiPaste,
  apiReplacementSchema,
  type CodeFile as ApiFile,
  visibilitySchema,
} from "@sniptide/contracts"
import { allowedPaste } from "@workspace/db/moderation"
import { paste as pasteTable, pasteFile } from "@workspace/db/schema"
import { and, eq, getTableColumns, sql } from "drizzle-orm"
import { z } from "zod"

import { runAfter } from "@/lib/after"
import { getDb } from "@/lib/db"
import { recordAccountRead } from "@/lib/instance-activity"
import { announceChange } from "@/lib/live/changes"
import { PasteBudgetError } from "@/lib/pastes/budget"
import { limits } from "@/lib/pastes/limits"
import {
  type CaptureReplacement,
  changePasteSharing,
  createPasteRecord,
  PasteCollectionError,
  type PasteOrigin,
  replacePaste,
  trashPasteRecord,
} from "@/lib/pastes/mutations"
import { parsePasteInput } from "@/lib/pastes/schema"
import { EXPIRIES, type Visibility } from "@/lib/pastes/types"
import { hit } from "@/lib/rate-limit"

import { ApiError } from "./http"
import { type CreateReceipt, createWithReceipt } from "./idempotency"
import { meterReads } from "./meter"
import {
  liveOwned,
  pasteKey,
  type PasteRecord,
  shareOrigin,
  toApiFile,
  toSummaryFields,
  UUID,
} from "./pastes-shared"

export {
  type ApiPaste,
  type ApiPasteSummary,
  apiCaptureSchema as captureSchema,
} from "@sniptide/contracts"
export { collectionCaptures, listCaptures, listQuerySchema, parseListQuery } from "./pastes-list"

export interface ApiSettings {
  visibility: Visibility
  expiresAt: string | null
  passwordProtected: boolean
  burnAfterRead: boolean
}

const settingsSchema = z
  .object({
    visibility: visibilitySchema.optional(),
    expiry: z.enum(EXPIRIES).optional(),
    password: z.string().min(1).max(200).nullable().optional(),
    burnAfterRead: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((field: unknown) => field !== undefined), {
    message: "Change at least one of visibility, expiry, password or burnAfterRead.",
  })

const pasteColumns = getTableColumns(pasteTable)

const filesColumn = sql<ApiFile[]>`coalesce((
  select json_agg(
    case when f.start_line is not null and f.end_line is not null
      then json_build_object('name', f.name, 'language', f.language, 'content', f.content,
        'lines', json_build_object('start', f.start_line, 'end', f.end_line))
      else json_build_object('name', f.name, 'language', f.language, 'content', f.content)
    end order by f.position, f.id)
  from ${pasteFile} f where f.paste_id = ${pasteTable}.id
), '[]'::json)`

function attachCaptureLines(
  parsedFiles: ReturnType<typeof parsePasteInput>["files"],
  rawFiles: z.infer<typeof captureSchema>["files"],
) {
  return parsedFiles.map((file, position) => ({
    ...file,
    startLine: rawFiles[position]?.lines?.start ?? null,
    endLine: rawFiles[position]?.lines?.end ?? null,
  }))
}

async function runWithPasteErrors<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof PasteBudgetError) throw new ApiError(413, error.message)
    if (error instanceof PasteCollectionError) throw new ApiError(404, error.message)
    throw error
  }
}

export async function createCapture(
  owner: string,
  input: unknown,
  receipt?: CreateReceipt,
  createdFrom?: PasteOrigin & { headers?: Headers },
): Promise<ApiPaste> {
  const quota = await hit([limits.create(owner)])
  if (!quota.allowed) {
    throw new ApiError(429, "Too many paste creates. Slow down.", quota.retryAfterSeconds)
  }
  const origin = await shareOrigin(createdFrom?.headers)
  const response = await runWithPasteErrors(() =>
    createWithReceipt(receipt, async (tx) => {
      const capture = captureSchema.parse(input)
      const data = parsePasteInput({
        title: capture.title,
        description: capture.description,
        files: capture.files.map(({ name, content }) => ({ name, content, language: "text" })),
        visibility: capture.visibility,
        expiry: "never",
        slug: "",
        collection: capture.collection,
        password: null,
        burnAfterRead: false,
      })
      const files = attachCaptureLines(data.files, capture.files)
      const created = await createPasteRecord(tx, {
        kind: "capture",
        actor: { kind: "token", userId: owner },
        origin: createdFrom,
        input: {
          title: data.title,
          description: data.description,
          visibility: data.visibility,
          collection: data.collection,
          tags: capture.tags,
          source: capture.source,
          files,
        },
      })
      const paste: ApiPaste = {
        id: created.id,
        slug: created.slug,
        url: `${origin}/${created.slug}`,
        title: data.title,
        description: data.description,
        visibility: data.visibility,
        collection: data.collection,
        tags: capture.tags,
        source: capture.source ?? null,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.createdAt.toISOString(),
        expiresAt: null,
        files: files.map(toApiFile),
      }
      return { paste }
    }),
  )
  await runAfter(() => announceChange(owner))
  return response.paste
}

export async function getCapture(
  owner: string,
  idOrSlug: string,
  { countRead = false, headers }: { countRead?: boolean; headers?: Headers } = {},
): Promise<ApiPaste | null> {
  const origin = await shareOrigin(headers)
  const [record] = await getDb()
    .select({ ...pasteColumns, files: filesColumn })
    .from(pasteTable)
    .where(
      and(
        allowedPaste(),
        UUID.test(idOrSlug) ? eq(pasteTable.id, idOrSlug) : eq(pasteTable.slug, idOrSlug),
        liveOwned(owner),
      ),
    )
  if (!record || record.files.length === 0) return null
  if (countRead) {
    meterReads([record.id])
    recordAccountRead(owner)
  }
  return { ...toSummaryFields(record, origin), files: record.files }
}

function buildCaptureReplacement(input: unknown): CaptureReplacement {
  const replacement = apiReplacementSchema.parse(input)
  const data = parsePasteInput({
    title: replacement.title,
    description: "",
    files: replacement.files.map(({ name, content }) => ({ name, content, language: "text" })),
    visibility: "private",
    expiry: "keep",
    slug: "",
    collection: null,
    password: "",
    burnAfterRead: false,
  })
  const parsed = captureSchema.parse(replacement)
  return {
    title: data.title,
    files: attachCaptureLines(data.files, parsed.files),
    ...(Object.hasOwn(replacement, "description")
      ? { description: z.string().trim().max(280).parse(parsed.description) }
      : {}),
    ...(Object.hasOwn(replacement, "visibility") ? { visibility: parsed.visibility } : {}),
    ...(Object.hasOwn(replacement, "collection") ? { collection: parsed.collection } : {}),
    ...(Object.hasOwn(replacement, "tags") ? { tags: parsed.tags } : {}),
    ...(Object.hasOwn(replacement, "source") ? { source: parsed.source } : {}),
  }
}

export async function updateCapture(
  owner: string,
  idOrSlug: string,
  input: unknown,
  headers?: Headers,
): Promise<ApiPaste> {
  const update = buildCaptureReplacement(input)
  const origin = await shareOrigin(headers)
  const updated = await runWithPasteErrors(() =>
    getDb().transaction(async (tx) => {
      const saved = await replacePaste(tx, pasteKey(idOrSlug), {
        kind: "capture",
        actor: { kind: "token", userId: owner },
        input: update,
      })
      if (!saved || "conflict" in saved) throw new ApiError(404, "No paste with that id.")
      return {
        ...toSummaryFields(saved.record, origin),
        files: saved.files.map((file) =>
          toApiFile({
            name: file.name,
            language: file.language,
            content: file.content,
            startLine: file.startLine ?? null,
            endLine: file.endLine ?? null,
          }),
        ),
      }
    }),
  )
  await runAfter(() => announceChange(owner))
  return updated
}

function settingsOf(record: PasteRecord): ApiSettings {
  return {
    visibility: record.visibility,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    passwordProtected: record.passwordHash !== null,
    burnAfterRead: record.burnAfterRead,
  }
}

export async function updateSettings(
  owner: string,
  idOrSlug: string,
  input: unknown,
): Promise<{ paste: Omit<ApiPaste, "files">; settings: ApiSettings }> {
  const settings = settingsSchema.parse(input)
  const origin = await shareOrigin()
  const result = await getDb().transaction(async (tx) => {
    const saved = await changePasteSharing(
      tx,
      { kind: "token", userId: owner },
      pasteKey(idOrSlug),
      settings,
    )
    if (!saved) throw new ApiError(404, "No paste with that id.")
    const [record] = await tx.select().from(pasteTable).where(eq(pasteTable.id, saved.id))
    if (!record) throw new ApiError(404, "No paste with that id.")
    return { paste: toSummaryFields(record, origin), settings: settingsOf(record) }
  })
  await runAfter(() => announceChange(owner))
  return result
}

export async function trashCapture(
  owner: string,
  idOrSlug: string,
): Promise<{ trashed: { id: string; slug: string } }> {
  const trashed = await getDb().transaction((tx) =>
    trashPasteRecord(tx, { kind: "token", userId: owner }, pasteKey(idOrSlug)),
  )
  if (!trashed) throw new ApiError(404, "No paste with that id.")
  await runAfter(() => announceChange(owner))
  return { trashed }
}

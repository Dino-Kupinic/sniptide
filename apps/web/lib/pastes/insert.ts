import "server-only"

import type { Database } from "@workspace/db"
import {
  paste as pasteTable,
  pasteFile,
  pasteRevision,
  type PasteSource,
} from "@workspace/db/schema"
import { sql } from "drizzle-orm"

import { snapshotOf } from "./snapshot"
import type { Visibility } from "./types"

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

export interface InsertedFile {
  name: string
  language: string
  content: string
  startLine?: number | null
  endLine?: number | null
}

// The parsed paste, already checked. Callers keep auth, rate limits, and slug checks.
export interface InsertedPaste {
  id: string
  slug: string
  ownerId: string
  title: string
  description: string
  bytes: number
  visibility: Visibility
  collection: string | null
  passwordHash?: string | null
  burnAfterRead?: boolean
  encryptionKeyId?: string | null
  expiresAt?: Date | null
  tags?: string[]
  source?: PasteSource | null
  files: InsertedFile[]
  createdAt: Date
  // Where it was created; the web editor unless an API, MCP or CLI capture says otherwise.
  createdVia?: "web" | "api" | "mcp" | "cli"
  createdByAgent?: string | null
}

export async function insertPaste(
  tx: Transaction,
  paste: InsertedPaste,
  options?: { generateSlug?: () => string },
): Promise<string> {
  let slug = paste.slug
  const values = (nextSlug: string) => ({
    id: paste.id,
    slug: nextSlug,
    ownerId: paste.ownerId,
    title: paste.title,
    description: paste.description,
    bytes: paste.bytes,
    firstLanguage: paste.files[0]?.language ?? null,
    visibility: paste.visibility,
    passwordHash: paste.passwordHash ?? null,
    burnAfterRead: paste.burnAfterRead ?? false,
    encryptionKeyId: paste.encryptionKeyId ?? null,
    collection: paste.collection,
    tags: paste.tags ?? [],
    source: paste.source ?? null,
    createdVia: paste.createdVia ?? "web",
    createdByAgent: paste.createdByAgent ?? null,
    createdAt: paste.createdAt,
    updatedAt: paste.createdAt,
    expiresAt: paste.expiresAt ?? null,
  })
  if (options?.generateSlug) {
    // Rely on the unique slug index instead of paying an extra SELECT round-trip before insert.
    for (;;) {
      slug = options.generateSlug()
      const [inserted] = await tx
        .insert(pasteTable)
        .values(values(slug))
        .onConflictDoNothing({ target: pasteTable.slug })
        .returning({ id: pasteTable.id })
      if (inserted) break
    }
  } else {
    await tx.insert(pasteTable).values(values(slug))
  }
  const snapshot = snapshotOf(paste, paste.files)
  if (paste.files.length > 0) {
    const fileRows = paste.files.map((file, position) => ({
      position,
      name: file.name,
      language: file.language,
      content: file.content,
      start_line: file.startLine ?? null,
      end_line: file.endLine ?? null,
    }))
    await tx.execute(sql`
      WITH ins_files AS (
        INSERT INTO ${pasteFile} (paste_id, position, name, language, content, start_line, end_line)
        SELECT ${paste.id}::uuid, v.position, v.name, v.language, v.content, v.start_line, v.end_line
        FROM json_to_recordset(${JSON.stringify(fileRows)}::text::json) AS v(
          position int,
          name text,
          language text,
          content text,
          start_line int,
          end_line int
        )
      )
      INSERT INTO ${pasteRevision} (paste_id, message, snapshot, created_at)
      VALUES (
        ${paste.id}::uuid,
        'Created',
        ${JSON.stringify(snapshot)}::text::jsonb,
        ${paste.createdAt.toISOString()}::timestamptz
      )`)
  } else {
    await tx.insert(pasteRevision).values({
      pasteId: paste.id,
      message: "Created",
      snapshot,
      createdAt: paste.createdAt,
    })
  }
  return slug
}

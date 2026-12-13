import "server-only"

import type { Database } from "@workspace/db"
import { allowedParent } from "@workspace/db/moderation"
import { pasteFile } from "@workspace/db/schema"
import { and, eq, inArray, sql } from "drizzle-orm"

import type { InsertedFile } from "./insert"

type PasteTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0]
type ExistingFile = typeof pasteFile.$inferSelect

interface FileUpdateRow {
  id: number
  position: number
  name: string
  language: string
  content: string
  start_line: number | null
  end_line: number | null
}

function isSameFile(old: ExistingFile, next: InsertedFile, position: number): boolean {
  return (
    old.position === position &&
    old.name === next.name &&
    old.language === next.language &&
    old.content === next.content &&
    old.startLine === (next.startLine ?? null) &&
    old.endLine === (next.endLine ?? null)
  )
}

function planFileDiff(before: ExistingFile[], files: InsertedFile[], pasteId: string) {
  const existing = [...before].sort((a, b) => a.position - b.position || a.id - b.id)
  const shared = Math.min(existing.length, files.length)
  const updates: FileUpdateRow[] = []

  for (let position = 0; position < shared; position++) {
    const old = existing[position]
    const next = files[position]
    if (!old || !next || isSameFile(old, next, position)) continue
    updates.push({
      id: old.id,
      position,
      name: next.name,
      language: next.language,
      content: next.content,
      start_line: next.startLine ?? null,
      end_line: next.endLine ?? null,
    })
  }

  return {
    updates,
    toDelete: existing.slice(shared).map((row) => row.id),
    toInsert: files.slice(shared).map((file, offset) => ({
      pasteId,
      position: shared + offset,
      ...file,
    })),
  }
}

async function applyFileUpdates(tx: PasteTransaction, pasteId: string, updates: FileUpdateRow[]) {
  const single = updates[0]
  if (updates.length === 1 && single) {
    await tx
      .update(pasteFile)
      .set({
        position: single.position,
        name: single.name,
        language: single.language,
        content: single.content,
        startLine: single.start_line,
        endLine: single.end_line,
      })
      .where(and(eq(pasteFile.id, single.id), eq(pasteFile.pasteId, pasteId)))
    return
  }
  if (updates.length <= 1) return
  await tx.execute(sql`
    UPDATE ${pasteFile} AS f
    SET position = v.position,
        name = v.name,
        language = v.language,
        content = v.content,
        start_line = v.start_line,
        end_line = v.end_line
    FROM json_to_recordset(${JSON.stringify(updates)}::text::json) AS v(
      id int,
      position int,
      name text,
      language text,
      content text,
      start_line int,
      end_line int
    )
    WHERE f.id = v.id AND f.paste_id = ${pasteId}`)
}

// Diffs existing paste_file rows in place when `before` is provided so unchanged files do zero
// writes and modified files execute in-place UPDATEs (avoiding file_usage_write churn and dead tuples).
export async function replacePasteFiles(
  tx: PasteTransaction,
  pasteId: string,
  files: InsertedFile[],
  before?: ExistingFile[],
) {
  if (!before) {
    await tx
      .delete(pasteFile)
      .where(and(allowedParent(pasteFile.pasteId), eq(pasteFile.pasteId, pasteId)))
    if (files.length > 0) {
      await tx
        .insert(pasteFile)
        .values(files.map((file, position) => ({ pasteId, position, ...file })))
    }
    return
  }

  const { updates, toDelete, toInsert } = planFileDiff(before, files, pasteId)
  if (toDelete.length > 0) {
    await tx
      .delete(pasteFile)
      .where(
        and(
          allowedParent(pasteFile.pasteId),
          eq(pasteFile.pasteId, pasteId),
          inArray(pasteFile.id, toDelete),
        ),
      )
  }
  await applyFileUpdates(tx, pasteId, updates)
  if (toInsert.length > 0) {
    await tx.insert(pasteFile).values(toInsert)
  }
}

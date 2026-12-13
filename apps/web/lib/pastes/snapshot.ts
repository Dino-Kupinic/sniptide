import "server-only"

import type { Database } from "@workspace/db"
import { pasteRevision, type RevisionSnapshot } from "@workspace/db/schema"
import { sql } from "drizzle-orm"

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

// Revisions keep a copy of the paste so it can be rolled back. Only the newest ones do, so a paste
// edited for years doesn't carry hundreds of copies; older entries stay in the history as a log.
export const SNAPSHOT_LIMIT = 20

export function snapshotOf(
  paste: { title: string; description: string },
  files: RevisionSnapshot["files"],
): RevisionSnapshot {
  return {
    title: paste.title,
    description: paste.description,
    files: files.map(({ name, language, content, startLine, endLine }) => ({
      name,
      language,
      content,
      startLine: startLine ?? null,
      endLine: endLine ?? null,
    })),
  }
}

export async function insertAndPruneRevision(
  tx: Transaction,
  input: {
    pasteId: string
    message: string
    snapshot: RevisionSnapshot
    createdAt: Date
  },
) {
  await tx.execute(sql`
    WITH inserted AS (
      INSERT INTO ${pasteRevision} (paste_id, message, snapshot, created_at)
      VALUES (
        ${input.pasteId}::uuid,
        ${input.message},
        ${JSON.stringify(input.snapshot)}::text::jsonb,
        ${input.createdAt.toISOString()}::timestamptz
      )
      RETURNING id
    )
    UPDATE ${pasteRevision}
    SET snapshot = NULL
    WHERE ${pasteRevision.pasteId} = ${input.pasteId}::uuid
      AND ${pasteRevision.snapshot} IS NOT NULL
      AND ${pasteRevision.id} NOT IN (SELECT id FROM inserted)
      AND ${pasteRevision.id} NOT IN (
        SELECT id FROM ${pasteRevision}
        WHERE ${pasteRevision.pasteId} = ${input.pasteId}::uuid
          AND ${pasteRevision.snapshot} IS NOT NULL
        ORDER BY ${pasteRevision.createdAt} DESC, ${pasteRevision.id} DESC
        LIMIT ${SNAPSHOT_LIMIT - 1}
      )`)
}

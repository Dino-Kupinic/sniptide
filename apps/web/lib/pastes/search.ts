import "server-only"

import type { Database } from "@workspace/db"
import { paste as pasteTable, pasteFile } from "@workspace/db/schema"
import { and, ilike, isNull, or, type SQL, sql } from "drizzle-orm"

import type { PasteSearchMatch } from "./types"

const MAX_QUERY_WORDS = 8

function queryWords(q: string) {
  return [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, MAX_QUERY_WORDS)
}

const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`

export function matchesQuery(q: string): SQL | undefined {
  return and(
    ...queryWords(q).map((word) => {
      const pattern = likePattern(word)
      return or(
        ilike(pasteTable.title, pattern),
        ilike(pasteTable.slug, pattern),
        ilike(pasteTable.description, pattern),
        sql`array_to_string(${pasteTable.tags}, ' ') ilike ${pattern}`,
        sql`exists (
          select 1 from ${pasteFile} f
          where f.paste_id = ${pasteTable}.id and (f.name ilike ${pattern} or f.content ilike ${pattern})
          offset 0)`,
      )
    }),
  )
}

export function matchesOwnQuery(q: string): SQL | undefined {
  const text = q.trim()
  if (!text) return undefined
  const pattern = likePattern(text)
  return or(
    ilike(pasteTable.title, pattern),
    ilike(pasteTable.slug, pattern),
    and(isNull(pasteTable.encryptionKeyId), matchesQuery(text)),
  )
}

const EXCERPT_CHARS = 80

const LEAD_CHARS = 12

const SHORT_LINE = 48

const WINDOW_CHARS = 200

export async function findMatches(
  db: Pick<Database, "execute">,
  hits: { id: string; title: string; slug: string }[],
  q: string,
): Promise<Map<string, PasteSearchMatch>> {
  const words = queryWords(q)
  const result = new Map<string, PasteSearchMatch>()
  const pending = hits.filter((hit) => words.some((word) => !shownIn(hit, word)))
  if (pending.length === 0) return result
  const list = (values: string[]) =>
    sql.join(
      values.map((value) => sql`${value}`),
      sql`, `,
    )
  const rows = await db.execute<{
    paste_id: string
    word: number
    name: string
    in_name: boolean
    line: number | null
    window: string | null
    cut_before: boolean
    cut_after: boolean
  }>(sql`
    select distinct on (f.paste_id, w.n)
      f.paste_id, w.n::int as word, f.name,
      strpos(lower(f.name), w.word) > 0 as in_name,
      case when m.at > 0 then
        length(left(f.content, m.at)) - length(replace(left(f.content, m.at), chr(10), '')) + 1
      end::int as line,
      case when m.at > 0 then
        substr(f.content, greatest(m.at - ${WINDOW_CHARS}, 1), ${WINDOW_CHARS * 2} + length(w.word))
      end as window,
      m.at > ${WINDOW_CHARS + 1} as cut_before,
      length(f.content) >= m.at + ${WINDOW_CHARS} + length(w.word) as cut_after
    from unnest(array[${list(words)}]::text[]) with ordinality as w(word, n)
    join ${pasteFile} f on f.paste_id in (${list(pending.map((hit) => hit.id))})
    cross join lateral (select strpos(lower(f.content), w.word) as at) m
    where strpos(lower(f.name), w.word) > 0 or m.at > 0
    order by f.paste_id, w.n, f.position`)
  for (const hit of pending) {
    const row = rows.find(
      (candidate) =>
        candidate.paste_id === hit.id && !shownIn(hit, words[candidate.word - 1] ?? ""),
    )
    if (!row) continue
    const word = words[row.word - 1] ?? ""

    const excerpt =
      !row.in_name && row.window
        ? lineAround(row.window, word, row.cut_before, row.cut_after)
        : null
    result.set(hit.id, { file: row.name, line: excerpt ? row.line : null, excerpt })
  }
  return result
}

function shownIn(hit: { title: string; slug: string }, word: string) {
  return hit.title.toLowerCase().includes(word) || hit.slug.toLowerCase().includes(word)
}

export function lineAround(
  window: string,
  word: string,
  cutBefore = false,
  cutAfter = false,
): string | null {
  const at = window.toLowerCase().indexOf(word)
  if (at === -1) return null
  const lineStart = window.lastIndexOf("\n", at) + 1
  const newline = window.indexOf("\n", at)
  const line = window.slice(lineStart, newline === -1 ? undefined : newline).replace(/\r$/, "")
  const indent = line.length - line.trimStart().length
  const text = line.trim()
  const offset = at - lineStart - indent
  let lead = text.length > SHORT_LINE && offset > LEAD_CHARS ? offset - LEAD_CHARS : 0

  const space = text.indexOf(" ", lead)
  if (lead > 0 && space !== -1 && space < offset - 1) lead = space + 1
  const before = lead > 0 || (cutBefore && lineStart === 0 && indent === 0)
  const after = lead + EXCERPT_CHARS < text.length || (cutAfter && newline === -1)
  return `${before ? "…" : ""}${text.slice(lead, lead + EXCERPT_CHARS)}${after ? "…" : ""}`
}

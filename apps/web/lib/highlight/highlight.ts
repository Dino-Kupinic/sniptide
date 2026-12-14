import "server-only"
import { createHash } from "node:crypto"

import { envInteger } from "@workspace/db/config"
import { highlightCache } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { getDb } from "@/lib/db"
import { highlightMarkdown, isMarkdownLanguage } from "@/lib/markdown/parse"
import type { PasteFile } from "@/lib/pastes/types"
import { observe, recordMetric } from "@/lib/telemetry"

import { editorLineCount } from "./editor-limits"
import { grammarFor } from "./grammars"
import { loadGrammar, tokenize } from "./shiki"
import { type HighlightedLines, type HighlightRole, highlightRoles } from "./types"

export { grammarFor }

const maxLines = 2000
const maxBytes = 200_000

interface Entry {
  lines: HighlightedLines
  bytes: number
  expires: number
}

const entries = new Map<string, Entry>()
const inFlight = new Map<string, Promise<HighlightedLines | undefined>>()
let residentBytes = 0

interface RunEntry {
  runs: string
  bytes: number
  expires: number
}
interface MarkdownCodeEntry {
  code: Record<string, HighlightedLines>
  expires: number
}
const runEntries = new Map<string, RunEntry>()
const runInFlight = new Map<string, Promise<string | undefined>>()
const markdownCodeEntries = new Map<string, MarkdownCodeEntry>()
let residentRunBytes = 0
const rendererVersion = "syntax-v1"

const STORE_FROM_BYTES = 2048

const roleIndex = Object.fromEntries(
  highlightRoles.map((role, index) => [role, index + 1]),
) as Record<HighlightRole, number>

const RUN_CODES = ["a", "k", "s", "c", "f", "t", "p", "m", "u", "h", "l", "i"] as const

interface PreparedFile {
  grammar: string
  code: string
  key: string
  contentBytes: number
}

const preparedFiles = new WeakMap<PasteFile, PreparedFile | null>()

function prepareFile(file: PasteFile): PreparedFile | null {
  const existing = preparedFiles.get(file)
  if (existing !== undefined) return existing
  const grammar = grammarFor(file)
  if (!grammar) {
    preparedFiles.set(file, null)
    return null
  }

  const code = file.content.endsWith("\n") ? file.content.slice(0, -1) : file.content
  const contentBytes = Buffer.byteLength(code, "utf8")
  if (contentBytes > maxBytes || editorLineCount(code, maxLines) > maxLines) {
    preparedFiles.set(file, null)
    return null
  }
  const prepared: PreparedFile = {
    grammar,
    code,
    contentBytes,
    key: `${rendererVersion}:${grammar}:${createHash("sha256").update(code).digest("hex")}`,
  }
  preparedFiles.set(file, prepared)
  return prepared
}

export function packRuns(lines: HighlightedLines): number[][] {
  const out: number[][] = []
  for (const line of lines) {
    const packed: number[] = []
    for (const token of line) {
      if (typeof token === "string") {
        packed.push(token.length, 0)
      } else {
        packed.push(token[0].length, roleIndex[token[1]] ?? 0)
      }
    }
    out.push(packed)
  }
  return out
}

export function unpackRuns(code: string, runs: number[][]): HighlightedLines | null {
  if (!Array.isArray(runs)) return null
  const lines: HighlightedLines = new Array(runs.length)
  const totalLen = code.length
  let pos = 0
  let lineIndex = 0

  while (true) {
    if (lineIndex >= runs.length) return null
    let end = pos
    while (end < totalLen) {
      const ch = code.charCodeAt(end)
      if (ch === 10 || ch === 13) break
      end++
    }
    const lineLen = end - pos
    const packed = runs[lineIndex]
    if (!Array.isArray(packed)) return null
    const line: HighlightedLines[number] = new Array(packed.length >> 1)
    let at = 0
    let outIdx = 0
    for (let run = 0; run < packed.length; run += 2) {
      const length = packed[run]
      const role = packed[run + 1]
      if (!Number.isInteger(length) || length === undefined || length < 0 || role === undefined)
        return null
      if (at + length > lineLen) return null
      const part = code.slice(pos + at, pos + at + length)
      at += length
      if (role === 0) line[outIdx++] = part
      else {
        const name = highlightRoles[role - 1]
        if (!name) return null
        line[outIdx++] = [part, name]
      }
    }
    if (at !== lineLen) return null
    lines[lineIndex++] = line
    if (end >= totalLen) break
    pos = code.charCodeAt(end) === 13 && code.charCodeAt(end + 1) === 10 ? end + 2 : end + 1
  }
  return lineIndex === runs.length ? lines : null
}

export function packedToRunString(code: string, runs: number[][]): string | null {
  if (!Array.isArray(runs)) return null
  const out: string[] = new Array(runs.length)
  const totalLen = code.length
  let pos = 0
  let lineIndex = 0

  while (true) {
    if (lineIndex >= runs.length) return null
    let end = pos
    while (end < totalLen) {
      const ch = code.charCodeAt(end)
      if (ch === 10 || ch === 13) break
      end++
    }
    const lineLen = end - pos
    const packed = runs[lineIndex]
    if (!Array.isArray(packed)) return null
    let at = 0
    let spec = ""
    for (let run = 0; run < packed.length; run += 2) {
      const length = packed[run]
      const role = packed[run + 1]
      if (!Number.isInteger(length) || length === undefined || length < 0 || role === undefined) {
        return null
      }
      if (at + length > lineLen) return null
      const codeChar = RUN_CODES[role]
      if (!codeChar) return null
      at += length
      if (length > 0) spec += length === 1 ? codeChar : `${codeChar}${length}`
    }
    if (at !== lineLen) return null
    out[lineIndex++] = spec
    if (end >= totalLen) break
    pos = code.charCodeAt(end) === 13 && code.charCodeAt(end + 1) === 10 ? end + 2 : end + 1
  }
  return lineIndex === runs.length ? out.join("\n") : null
}

function linesToRunString(lines: HighlightedLines): string {
  const out: string[] = new Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? []
    let spec = ""
    for (const token of line) {
      const len = typeof token === "string" ? token.length : token[0].length
      if (len === 0) continue
      const idx = typeof token === "string" ? 0 : (roleIndex[token[1]] ?? 0)
      const codeChar = RUN_CODES[idx] ?? "a"
      spec += len === 1 ? codeChar : `${codeChar}${len}`
    }
    out[i] = spec
  }
  return out.join("\n")
}

async function storedOrTokenizedRuns(
  key: string,
  grammar: string,
  code: string,
  contentBytes: number,
): Promise<string> {
  const kept = contentBytes >= STORE_FROM_BYTES
  if (kept) {
    try {
      const [row] = await getDb()
        .select({ runs: highlightCache.runs })
        .from(highlightCache)
        .where(eq(highlightCache.key, key))
      const runStr = row ? packedToRunString(code, row.runs) : null
      if (runStr !== null) {
        recordMetric("highlight:stored", 0)
        return runStr
      }
    } catch {}
  }
  const lines = tokenize(await loadGrammar(grammar), code, grammar)
  if (kept) {
    try {
      const packed = packRuns(lines)
      await getDb()
        .insert(highlightCache)
        .values({ key, runs: packed })
        .onConflictDoUpdate({
          target: highlightCache.key,
          set: { runs: packed, createdAt: new Date() },
        })
    } catch {
      console.warn(JSON.stringify({ event: "highlight_store_failed" }))
    }
  }
  return linesToRunString(lines)
}

async function storedOrTokenized(key: string, grammar: string, code: string, contentBytes: number) {
  const kept = contentBytes >= STORE_FROM_BYTES
  if (kept) {
    try {
      const [row] = await getDb()
        .select({ runs: highlightCache.runs })
        .from(highlightCache)
        .where(eq(highlightCache.key, key))
      const lines = row ? unpackRuns(code, row.runs) : null
      if (lines) {
        recordMetric("highlight:stored", 0)
        return lines
      }
    } catch {}
  }
  const lines = tokenize(await loadGrammar(grammar), code, grammar)
  if (kept) {
    try {
      const packed = packRuns(lines)
      await getDb()
        .insert(highlightCache)
        .values({ key, runs: packed })
        .onConflictDoUpdate({
          target: highlightCache.key,
          set: { runs: packed, createdAt: new Date() },
        })
    } catch {
      console.warn(JSON.stringify({ event: "highlight_store_failed" }))
    }
  }
  return lines
}

function estimateTokenBytes(lines: HighlightedLines): number {
  let bytes = 2
  for (const line of lines) {
    bytes += 3
    for (const token of line) {
      bytes +=
        typeof token === "string"
          ? Buffer.byteLength(token, "utf8") + 3
          : Buffer.byteLength(token[0], "utf8") + token[1].length + 8
    }
  }
  return bytes
}

async function tokenizeFile(file: PasteFile): Promise<HighlightedLines | undefined> {
  const prepared = prepareFile(file)
  if (!prepared) return undefined
  const { grammar, code, key, contentBytes } = prepared

  const cached = entries.get(key)
  if (cached && cached.expires > Date.now()) {
    entries.delete(key)
    entries.set(key, cached)
    recordMetric("highlight:hit", 0)
    return cached.lines
  }
  if (cached) {
    entries.delete(key)
    residentBytes -= cached.bytes
  }
  const pending = inFlight.get(key)
  if (pending) return pending
  recordMetric("highlight:miss", 0)
  const work = observe("highlight:tokenize", async () => {
    const lines = await storedOrTokenized(key, grammar, code, contentBytes)
    const bytes = estimateTokenBytes(lines)
    if (bytes > 1024 * 1024) return undefined
    const capacity = envInteger("HIGHLIGHT_CACHE_BYTES", 32 * 1024 * 1024, 0, 256 * 1024 * 1024)
    const previous = entries.get(key)
    if (previous) {
      entries.delete(key)
      residentBytes -= previous.bytes
    }
    while ((residentBytes + bytes > capacity || entries.size >= 1024) && entries.size) {
      const oldest = entries.entries().next().value
      if (!oldest) break
      entries.delete(oldest[0])
      residentBytes -= oldest[1].bytes
    }
    if (bytes <= capacity) {
      entries.set(key, { lines, bytes, expires: Date.now() + 600000 })
      residentBytes += bytes
    }
    return lines
  })
  if (inFlight.size < 64) inFlight.set(key, work)
  try {
    return await work
  } finally {
    inFlight.delete(key)
  }
}

async function tokenizeFileRuns(file: PasteFile): Promise<string | undefined> {
  const prepared = prepareFile(file)
  if (!prepared) return undefined
  const { grammar, code, key, contentBytes } = prepared

  const cached = runEntries.get(key)
  if (cached && cached.expires > Date.now()) {
    runEntries.delete(key)
    runEntries.set(key, cached)
    recordMetric("highlight:hit", 0)
    return cached.runs
  }
  if (cached) {
    runEntries.delete(key)
    residentRunBytes -= cached.bytes
  }
  const existingLines = entries.get(key)
  if (existingLines && existingLines.expires > Date.now()) {
    recordMetric("highlight:hit", 0)
    return linesToRunString(existingLines.lines)
  }
  const pending = runInFlight.get(key)
  if (pending) return pending
  recordMetric("highlight:miss", 0)
  const work = observe("highlight:tokenize", async () => {
    const runs = await storedOrTokenizedRuns(key, grammar, code, contentBytes)
    const bytes = runs.length * 2
    const capacity = envInteger("HIGHLIGHT_CACHE_BYTES", 32 * 1024 * 1024, 0, 256 * 1024 * 1024)
    const previous = runEntries.get(key)
    if (previous) {
      runEntries.delete(key)
      residentRunBytes -= previous.bytes
    }
    while ((residentRunBytes + bytes > capacity || runEntries.size >= 4096) && runEntries.size) {
      const oldest = runEntries.entries().next().value
      if (!oldest) break
      runEntries.delete(oldest[0])
      residentRunBytes -= oldest[1].bytes
    }
    if (bytes <= capacity) {
      runEntries.set(key, { runs, bytes, expires: Date.now() + 600000 })
      residentRunBytes += bytes
    }
    return runs
  })
  if (runInFlight.size < 64) runInFlight.set(key, work)
  try {
    return await work
  } finally {
    runInFlight.delete(key)
  }
}

export type HighlightedRunFile<F extends PasteFile = PasteFile> = F & {
  runs?: string
  markdownCode?: Record<string, HighlightedLines>
}

function markdownCacheKey(content: string): string {
  return `${rendererVersion}:md:${createHash("sha256").update(content).digest("hex")}`
}

function getCachedMarkdownCode(
  content: string,
  now: number,
): Record<string, HighlightedLines> | undefined {
  const key = markdownCacheKey(content)
  const cached = markdownCodeEntries.get(key)
  if (!cached || cached.expires <= now) {
    if (cached) markdownCodeEntries.delete(key)
    return undefined
  }
  markdownCodeEntries.delete(key)
  markdownCodeEntries.set(key, cached)
  return cached.code
}

async function highlightMarkdownCached(
  content: string,
): Promise<Record<string, HighlightedLines> | undefined> {
  const now = Date.now()
  const existing = getCachedMarkdownCode(content, now)
  if (existing !== undefined) return existing
  const code = await highlightMarkdown(content).catch(() => undefined)
  if (!code) return undefined
  const key = markdownCacheKey(content)
  if (markdownCodeEntries.size >= 256) {
    const oldest = markdownCodeEntries.keys().next().value
    if (oldest !== undefined) markdownCodeEntries.delete(oldest)
  }
  markdownCodeEntries.set(key, { code, expires: Date.now() + 600_000 })
  return code
}

export function highlightFilesRunsCached<F extends PasteFile>(
  files: F[],
): HighlightedRunFile<F>[] | null {
  const now = Date.now()
  const out: HighlightedRunFile<F>[] = []
  for (const file of files) {
    let markdownCode: Record<string, HighlightedLines> | undefined
    if (isMarkdownLanguage(file.language) && Buffer.byteLength(file.content, "utf8") <= maxBytes) {
      markdownCode = getCachedMarkdownCode(file.content, now)
      if (markdownCode === undefined) return null
    }
    const prepared = prepareFile(file)
    let runs: string | undefined
    if (prepared) {
      const cached = runEntries.get(prepared.key)
      if (!cached || cached.expires <= now) return null
      runEntries.delete(prepared.key)
      runEntries.set(prepared.key, cached)
      recordMetric("highlight:hit", 0)
      runs = cached.runs
    }
    const hasMarkdownCode = markdownCode && Object.keys(markdownCode).length > 0
    if (runs === undefined && !hasMarkdownCode) {
      out.push(file)
    } else {
      out.push({
        ...file,
        ...(runs !== undefined ? { runs } : {}),
        ...(hasMarkdownCode ? { markdownCode } : {}),
      })
    }
  }
  return out
}

export async function highlightFilesRuns<F extends PasteFile>(
  files: F[],
): Promise<HighlightedRunFile<F>[]> {
  return Promise.all(
    files.map(async (file) => {
      try {
        const [runs, markdownCode] = await Promise.all([
          tokenizeFileRuns(file),
          isMarkdownLanguage(file.language) && Buffer.byteLength(file.content, "utf8") <= maxBytes
            ? highlightMarkdownCached(file.content)
            : Promise.resolve(undefined),
        ])
        const hasMarkdownCode = markdownCode && Object.keys(markdownCode).length > 0
        if (runs === undefined && !hasMarkdownCode) return file
        return {
          ...file,
          ...(runs !== undefined ? { runs } : {}),
          ...(hasMarkdownCode ? { markdownCode } : {}),
        }
      } catch (error) {
        console.error(`Could not highlight ${file.name}`, error)
        return file
      }
    }),
  )
}

export type HighlightedFile<F extends PasteFile = PasteFile> = F & {
  lines?: HighlightedLines
  markdownCode?: Record<string, HighlightedLines>
}

export function highlightFilesCached<F extends PasteFile>(files: F[]): HighlightedFile<F>[] | null {
  const now = Date.now()
  const out: HighlightedFile<F>[] = []
  for (const file of files) {
    if (isMarkdownLanguage(file.language) && Buffer.byteLength(file.content, "utf8") <= maxBytes)
      return null
    const prepared = prepareFile(file)
    if (!prepared) {
      out.push(file)
      continue
    }
    const cached = entries.get(prepared.key)
    if (!cached || cached.expires <= now) return null
    entries.delete(prepared.key)
    entries.set(prepared.key, cached)
    recordMetric("highlight:hit", 0)
    out.push({ ...file, lines: cached.lines })
  }
  return out
}

export async function highlightFiles<F extends PasteFile>(
  files: F[],
): Promise<HighlightedFile<F>[]> {
  return Promise.all(
    files.map(async (file) => {
      try {
        const [lines, markdownCode] = await Promise.all([
          tokenizeFile(file),
          isMarkdownLanguage(file.language) && Buffer.byteLength(file.content, "utf8") <= maxBytes
            ? highlightMarkdown(file.content).catch(() => undefined)
            : Promise.resolve(undefined),
        ])
        const hasMarkdownCode = markdownCode && Object.keys(markdownCode).length > 0
        if (!lines && !hasMarkdownCode) return file
        return {
          ...file,
          ...(lines ? { lines } : {}),
          ...(hasMarkdownCode ? { markdownCode } : {}),
        }
      } catch (error) {
        console.error(`Could not highlight ${file.name}`, error)
        return file
      }
    }),
  )
}

import { scrubUrl } from "@/lib/analytics"

const MAX_MESSAGE = 1000

const replacements: [RegExp, string | ((match: string, ...groups: string[]) => string)][] = [
  [/(\bparams:)[\s\S]*$/i, "$1 [redacted]"],
  [/\b(?:https?|wss?):\/\/[^\s"'`<>)]+/gi, (url) => scrubUrl(url)],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, "[email]"],
  [/\b(?:bearer|basic)\s+[\w.~+/=-]+/gi, "[credential]"],
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]"],
  [/\b(?:snpt|phc|phx|sk|pk|ghp|gho|github_pat|xox[abp])_[\w-]+/gi, "[token]"],

  [/\b(?=[\w-]*\d)[\w-]{24,}\b/g, "[token]"],

  [/(\([\w", ]+\)=)\([^)]*\)/g, "$1([redacted])"],
  [/"(?:[^"\\\n]|\\.)*"/g, '"[redacted]"'],
  [/'(?:[^'\\\n]|\\.)*'/g, "'[redacted]'"],
  [/`[^`\n]*`/g, "`[redacted]`"],
  [/“[^”\n]*”/g, "“[redacted]”"],
  [/@[A-Za-z0-9][\w-]*\/[\w.~-]+/g, "@[handle]/[slug]"],
]

export function scrubErrorText(value: string) {
  let text = value
  for (const [pattern, replacement] of replacements) {
    text = text.replace(pattern, replacement as string)
  }
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)}…` : text
}

export interface StackFrame {
  platform: "node:javascript"
  filename: string
  function: string
  lineno?: number
  colno?: number
  in_app: boolean
}

const FRAME =
  /^\s*at (?:(?:async )?(.+?) \((.+?)(?::(\d+))?(?::(\d+))?\)|(.+?)(?::(\d+))?(?::(\d+))?)$/

function scrubFilename(filename: string) {
  if (/^data:/i.test(filename)) return "data:[redacted]"
  return scrubErrorText(filename.replace(/[?#].*$/, ""))
}

export function parseStack(stack: string | undefined, limit = 50): StackFrame[] {
  if (!stack) return []
  const frames: StackFrame[] = []
  for (const line of stack.split("\n")) {
    const match = FRAME.exec(line)
    if (!match) continue
    const [, fn, file, line1, col1, bareFile, line2, col2] = match
    const filename = file ?? bareFile
    if (!filename) continue
    const lineno = Number(line1 ?? line2)
    const colno = Number(col1 ?? col2)
    frames.push({
      platform: "node:javascript",
      filename: scrubFilename(filename),
      function: fn ? scrubErrorText(fn) : "?",
      ...(Number.isFinite(lineno) ? { lineno } : {}),
      ...(Number.isFinite(colno) ? { colno } : {}),
      in_app: !/node_modules|^node:|^internal\//.test(filename),
    })
    if (frames.length >= limit) break
  }
  return frames.reverse()
}

export interface ScrubbedException {
  type: string
  value: string
  mechanism: { type: string; handled: boolean; synthetic: boolean }
  stacktrace: { type: "raw"; frames: StackFrame[] }
}

function errorCode(error: Error) {
  const code = (error as { code?: unknown }).code
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,39}$/.test(code) ? code : undefined
}

function errorValue(error: Error) {
  const message = scrubErrorText(error.message)
  const code = errorCode(error)
  if (!code || message.includes(code)) return message
  return message ? `${message} (${code})` : code
}

export function toExceptionList(error: unknown, mechanism: string, handled = false) {
  const list: ScrubbedException[] = []
  const queue: unknown[] = [error]
  const seen = new Set<unknown>()
  while (queue.length > 0 && list.length < 4) {
    const current = queue.shift()
    if (current === undefined || current === null || seen.has(current)) continue
    seen.add(current)
    const error = current instanceof Error ? current : undefined
    const name = error ? error.name || error.constructor.name : "Error"
    list.push({
      type: /^[\w$.]{1,80}$/.test(name) ? name : "Error",
      value: error
        ? errorValue(error)
        : scrubErrorText(typeof current === "string" ? current : "Non-Error thrown"),
      mechanism: { type: mechanism, handled, synthetic: !error },
      stacktrace: { type: "raw", frames: error ? parseStack(error.stack) : [] },
    })
    if (error instanceof AggregateError && Array.isArray(error.errors)) queue.push(...error.errors)
    if (error) queue.push(error.cause)
  }
  return list
}

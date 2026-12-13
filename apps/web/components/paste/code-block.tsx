import { cn } from "@sniptide/ui/lib/utils"
import type { ComponentProps, CSSProperties, ReactNode } from "react"

import type { HighlightedLines, HighlightedToken, HighlightRole } from "@/lib/highlight/types"

// Colours come from the --syntax-* variables, which switch with the theme.
const roleClass: Record<HighlightRole, string> = {
  keyword: "text-(color:--syntax-keyword)",
  string: "text-(color:--syntax-string)",
  constant: "text-(color:--syntax-constant)",
  function: "text-(color:--syntax-function)",
  type: "text-(color:--syntax-type)",
  property: "text-(color:--syntax-property)",
  comment: "text-(color:--syntax-comment) italic",
  punctuation: "text-(color:--syntax-punctuation)",
  heading: "text-(color:--syntax-keyword) font-semibold",
  link: "text-(color:--syntax-link)",
  invalid: "text-(color:--syntax-invalid)",
}

// Single-character class codes matching globals.css (.cb-l .k etc.).
const roleCode: Record<HighlightRole, string> = {
  keyword: "k",
  string: "s",
  constant: "c",
  function: "f",
  type: "t",
  property: "p",
  comment: "m",
  punctuation: "u",
  heading: "h",
  link: "l",
  invalid: "i",
}

const VALID_ROLE_CODES: Record<number, string> = {
  107: "k",
  115: "s",
  99: "c",
  102: "f",
  116: "t",
  112: "p",
  109: "m",
  117: "u",
  104: "h",
  108: "l",
  105: "i",
}

interface RenderedLines {
  nodes: ReactNode[]
  lineCount: number
}

const renderedLinesCache = new WeakMap<HighlightedLines, RenderedLines>()
const encodedRunsCache = new WeakMap<HighlightedLines, string>()

const MAX_RUN_RENDER_CACHE = 64
const runRenderCache = new Map<string, { runs: string; rendered: RenderedLines }>()

// Packs syntax token boundaries into a compact string (`<roleCode><len?>...` per line) so client
// code viewers receive syntax spans without duplicating source text or HTML in the RSC payload.
export function encodeHighlightRuns(lines: HighlightedLines): string {
  const cached = encodedRunsCache.get(lines)
  if (cached !== undefined) return cached
  const out: string[] = []
  for (const line of lines) {
    let spec = ""
    for (const token of line) {
      const text = typeof token === "string" ? token : token[0]
      const len = text.length
      if (len === 0) continue
      const code = typeof token === "string" ? "a" : roleCode[token[1]]
      spec += len === 1 ? code : `${code}${len}`
    }
    out.push(spec)
  }
  const encoded = out.join("\n")
  encodedRunsCache.set(lines, encoded)
  return encoded
}

function pushText(children: ReactNode[], text: string) {
  if (!text) return
  const last = children.length - 1
  if (last >= 0 && typeof children[last] === "string") {
    children[last] = `${children[last]}${text}`
  } else {
    children.push(text)
  }
}

function renderPlainLines(content: string, mobileMaxLines?: number): RenderedLines {
  const customCollapse = mobileMaxLines !== undefined && mobileMaxLines !== 6
  const trimmed = content.endsWith("\n") ? content.slice(0, -1) : content
  const rawLines = trimmed.split("\n")
  const nodes: ReactNode[] = new Array(rawLines.length)
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? ""
    nodes[i] = (
      <li
        key={i}
        data-slot="code-row"
        className={customCollapse && i >= mobileMaxLines ? "max-lg:hidden" : undefined}
      >
        <code>{line || " "}</code>
      </li>
    )
  }
  return { nodes, lineCount: rawLines.length }
}

function renderFromRuns(content: string, runs: string, mobileMaxLines?: number): RenderedLines {
  const customCollapse = mobileMaxLines !== undefined && mobileMaxLines !== 6
  if (!customCollapse) {
    const cached = runRenderCache.get(content)
    if (cached && cached.runs === runs) return cached.rendered
  }
  const trimmed = content.endsWith("\n") ? content.slice(0, -1) : content
  const rawLines = trimmed.split("\n")
  const runLines = runs.split("\n")
  if (runLines.length !== rawLines.length) return renderPlainLines(content, mobileMaxLines)

  const nodes: ReactNode[] = new Array(rawLines.length)
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i] ?? ""
    const liClass = customCollapse && i >= mobileMaxLines ? "max-lg:hidden" : undefined
    if (line.length === 0) {
      nodes[i] = (
        <li key={i} data-slot="code-row" className={liClass}>
          <code> </code>
        </li>
      )
      continue
    }
    const spec = runLines[i] ?? ""
    let pos = 0
    let j = 0
    let spanKey = 0
    const children: ReactNode[] = []
    while (j < spec.length && pos < line.length) {
      const code = spec.charCodeAt(j++)
      let len = 0
      while (j < spec.length) {
        const d = spec.charCodeAt(j) - 48
        if (d < 0 || d > 9) break
        len = len * 10 + d
        j++
      }
      if (len === 0) len = 1
      const slice = line.slice(pos, pos + len)
      pos += len
      const cls = VALID_ROLE_CODES[code]
      if (cls) {
        children.push(
          <i key={spanKey++} className={cls}>
            {slice}
          </i>,
        )
      } else {
        pushText(children, slice)
      }
    }
    if (pos < line.length) pushText(children, line.slice(pos))
    nodes[i] = (
      <li key={i} data-slot="code-row" className={liClass}>
        <code>{children.length === 1 ? children[0] : children}</code>
      </li>
    )
  }
  const rendered: RenderedLines = { nodes, lineCount: rawLines.length }
  if (!customCollapse) {
    if (runRenderCache.size >= MAX_RUN_RENDER_CACHE) {
      const oldest = runRenderCache.keys().next().value
      if (oldest !== undefined) runRenderCache.delete(oldest)
    }
    runRenderCache.set(content, { runs, rendered })
  }
  return rendered
}

function renderCodeLines(
  content: string,
  highlighted?: HighlightedLines,
  mobileMaxLines?: number,
  runs?: string,
): RenderedLines {
  const customCollapse = mobileMaxLines !== undefined && mobileMaxLines !== 6
  if (highlighted) {
    if (!customCollapse) {
      const cached = renderedLinesCache.get(highlighted)
      if (cached) return cached
    }
    const nodes: ReactNode[] = new Array(highlighted.length)
    for (let i = 0; i < highlighted.length; i++) {
      const line = highlighted[i] ?? []
      const liClass = customCollapse && i >= mobileMaxLines ? "max-lg:hidden" : undefined
      if (line.length === 0) {
        nodes[i] = (
          <li key={i} data-slot="code-row" className={liClass}>
            <code> </code>
          </li>
        )
        continue
      }
      let spanKey = 0
      const children: ReactNode[] = []
      for (const token of line) {
        if (typeof token === "string") {
          pushText(children, token)
        } else {
          children.push(
            <i key={spanKey++} className={roleCode[token[1]]}>
              {token[0]}
            </i>,
          )
        }
      }
      nodes[i] = (
        <li key={i} data-slot="code-row" className={liClass}>
          <code>{children.length === 1 ? children[0] : children}</code>
        </li>
      )
    }
    const result = { nodes, lineCount: highlighted.length }
    if (!customCollapse) renderedLinesCache.set(highlighted, result)
    return result
  }

  if (runs !== undefined) {
    return renderFromRuns(content, runs, mobileMaxLines)
  }

  return renderPlainLines(content, mobileMaxLines)
}

export function renderToken(token: HighlightedToken, index: number) {
  if (typeof token === "string") return token
  return (
    <span key={index} className={roleClass[token[1]]}>
      {token[0]}
    </span>
  )
}

// Line-numbered code uses Paper Mono and plain ink unless the page passes `highlighted` lines
// or packed `runs` (see lib/highlight), then syntax-coloured. Each line is its own row so a
// wrapped line keeps its CSS-counter line number aligned with its first visual line.
export function CodeBlock({
  content,
  highlighted,
  runs,
  wrap = false,
  mobileMaxLines,
  lineNumbers = true,
  className,
  ...props
}: {
  content: string
  highlighted?: HighlightedLines
  runs?: string
  wrap?: boolean
  mobileMaxLines?: number
  lineNumbers?: boolean
} & Omit<ComponentProps<"div">, "children">) {
  const { nodes, lineCount } = renderCodeLines(content, highlighted, mobileMaxLines, runs)
  const gutterStyle = { "--cb-g": `${String(lineCount).length}ch` } as CSSProperties

  return (
    <div
      {...props}
      className={cn("overflow-x-auto p-4 font-mono text-[13px] leading-[22px]", className)}
    >
      <ol
        data-slot="code-list"
        style={gutterStyle}
        className={cn(
          "cb-l min-w-full",
          wrap ? "break-words whitespace-pre-wrap" : "w-max whitespace-pre",
          !lineNumbers && "cb-nonum",
          mobileMaxLines === 6 && "cb-fold",
        )}
      >
        {nodes}
      </ol>
    </div>
  )
}

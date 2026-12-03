import { cn } from "@sniptide/ui/lib/utils"
import type { ComponentProps } from "react"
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

export function renderToken(token: HighlightedToken, index: number) {
  if (typeof token === "string") return token
  return (
    <span key={index} className={roleClass[token[1]]}>
      {token[0]}
    </span>
  )
}

const htmlCache = new WeakMap<HighlightedLines, string>()

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

// Builds the <ol> inner markup once per cached HighlightedLines object so public share pages emit
// one HTML string instead of hundreds of per-token React elements in SSR and RSC flight payloads.
function renderCodeListHtml(
  content: string,
  highlighted: HighlightedLines | undefined,
  lineNumbers: boolean,
): string {
  if (highlighted && lineNumbers) {
    const cached = htmlCache.get(highlighted)
    if (cached !== undefined) return cached
  }
  const lines = highlighted ?? content.replace(/\n$/, "").split("\n")
  const gutter = `${String(lines.length).length}ch`
  const hiddenAttr = lineNumbers ? "" : " hidden"
  const parts: string[] = new Array(lines.length)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let body = " "
    if (typeof line === "string") {
      body = line ? escapeHtml(line) : " "
    } else if (line && line.length > 0) {
      let row = ""
      for (let j = 0; j < line.length; j++) {
        const token = line[j]
        if (typeof token === "string") {
          row += escapeHtml(token)
        } else if (token) {
          row += `<span class="${roleClass[token[1]]}">${escapeHtml(token[0])}</span>`
        }
      }
      body = row
    }
    parts[i] =
      `<li data-slot="code-row" class="flex gap-[18px]"><span${hiddenAttr} aria-hidden="true" style="min-width:${gutter}" class="shrink-0 text-right text-muted-foreground select-none">${i + 1}</span><code data-slot="code-text" class="min-w-0 whitespace-pre">${body}</code></li>`
  }
  const html = parts.join("")
  if (highlighted && lineNumbers) htmlCache.set(highlighted, html)
  return html
}

// Line-numbered code uses Paper Mono and plain ink unless the page passes `highlighted` lines
// (see lib/highlight), then syntax-coloured. Each line is its own row so a wrapped line keeps its
// number aligned with its first visual line. `mobileMaxLines` only applies below the lg
// breakpoint, so one render serves both layouts.
export function CodeBlock({
  content,
  highlighted,
  wrap = false,
  mobileMaxLines,
  lineNumbers = true,
  staticHtml = false,
  className,
  ...props
}: {
  content: string
  highlighted?: HighlightedLines
  wrap?: boolean
  mobileMaxLines?: number
  lineNumbers?: boolean
  // Render highlighted rows from a cached escaped HTML string to avoid serializing per-token React
  // elements into RSC flight payloads. Only supported when wrap and mobileMaxLines are CSS-driven.
  staticHtml?: boolean
} & Omit<ComponentProps<"div">, "children">) {
  if (staticHtml && !wrap && mobileMaxLines === undefined) {
    return (
      <div
        {...props}
        className={cn("overflow-x-auto p-4 font-mono text-[13px] leading-[22px]", className)}
      >
        <ol
          data-slot="code-list"
          className="min-w-full w-max"
          dangerouslySetInnerHTML={{
            __html: renderCodeListHtml(content, highlighted, lineNumbers),
          }}
        />
      </div>
    )
  }
  const lines = highlighted ?? content.replace(/\n$/, "").split("\n")
  const gutter = `${String(lines.length).length}ch`

  return (
    <div
      {...props}
      className={cn("overflow-x-auto p-4 font-mono text-[13px] leading-[22px]", className)}
    >
      <ol data-slot="code-list" className={cn("min-w-full", !wrap && "w-max")}>
        {lines.map((line, index) => (
          <li
            key={index}
            data-slot="code-row"
            className={cn(
              "flex gap-[18px]",
              mobileMaxLines !== undefined && index >= mobileMaxLines && "max-lg:hidden",
            )}
          >
            <span
              hidden={!lineNumbers}
              aria-hidden="true"
              style={{ minWidth: gutter }}
              className="shrink-0 text-right text-muted-foreground select-none"
            >
              {index + 1}
            </span>
            <code
              data-slot="code-text"
              className={cn("min-w-0", wrap ? "break-words whitespace-pre-wrap" : "whitespace-pre")}
            >
              {typeof line === "string" ? line || " " : line.length ? line.map(renderToken) : " "}
            </code>
          </li>
        ))}
      </ol>
    </div>
  )
}

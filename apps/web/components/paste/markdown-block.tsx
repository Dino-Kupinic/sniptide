"use client"

import { cn } from "@sniptide/ui/lib/utils"
import { toJsxRuntime } from "hast-util-to-jsx-runtime"
import * as React from "react"
import { Fragment, jsx, jsxs } from "react/jsx-runtime"

import type { HighlightedLines } from "@/lib/highlight/types"
import {
  fenceLanguageFromClassName,
  grammarForFence,
  markdownCodeKey,
  parseMarkdown,
} from "@/lib/markdown/parse"

import { renderToken } from "./code-block"

function extractText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(extractText).join("")
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children)
  }
  return ""
}

function MarkdownCodeFence({
  language,
  code,
  initialLines,
}: {
  language?: string
  code: string
  initialLines?: HighlightedLines
}) {
  const [clientLines, setClientLines] = React.useState<{
    key: string
    lines: HighlightedLines
  } | null>(null)
  const grammar = React.useMemo(() => grammarForFence(language), [language])
  const requestKey = grammar ? `${grammar}\0${code}` : ""

  React.useEffect(() => {
    if (initialLines || !grammar || !code || code.length > 50_000) return
    let cancelled = false
    import("@/lib/highlight/shiki")
      .then(async ({ loadGrammar, tokenize }) => {
        const core = await loadGrammar(grammar)
        if (cancelled) return
        setClientLines({ key: requestKey, lines: tokenize(core, code, grammar) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [initialLines, grammar, code, requestKey])

  const highlighted =
    initialLines ?? (clientLines?.key === requestKey ? clientLines.lines : undefined)
  const lines = highlighted ?? code.split("\n")

  return (
    <div className="my-4 overflow-hidden rounded-md border border-border bg-muted/60 dark:bg-sidebar">
      {language ? (
        <div className="border-b border-border px-3.5 py-1.5 font-mono text-[11px] text-muted-foreground select-none">
          {language}
        </div>
      ) : null}
      <pre className="overflow-x-auto p-3.5 font-mono text-[13px] leading-[22px]">
        <code>
          {lines.map((line, index) => (
            <React.Fragment key={index}>
              {typeof line === "string" ? line : line.map(renderToken)}
              {index < lines.length - 1 ? "\n" : null}
            </React.Fragment>
          ))}
        </code>
      </pre>
    </div>
  )
}

export function MarkdownBlock({
  content,
  codeHighlights,
  mobileCollapsed = false,
  className,
  ...props
}: {
  content: string
  codeHighlights?: Record<string, HighlightedLines>
  mobileCollapsed?: boolean
} & Omit<React.ComponentProps<"div">, "children">) {
  const rendered = React.useMemo(() => {
    const tree = parseMarkdown(content)
    return toJsxRuntime(tree, {
      Fragment,
      jsx,
      jsxs,
      components: {
        h1: ({ className: c, ...p }) => (
          <h1
            {...p}
            className={cn(
              "mt-6 mb-3 border-b border-border pb-1.5 font-heading text-2xl leading-tight font-bold tracking-[-0.02em] text-foreground first:mt-0",
              c,
            )}
          />
        ),
        h2: ({ className: c, ...p }) => (
          <h2
            {...p}
            className={cn(
              "mt-6 mb-2.5 border-b border-border pb-1 font-heading text-xl leading-snug font-bold tracking-[-0.015em] text-foreground first:mt-0",
              c,
            )}
          />
        ),
        h3: ({ className: c, ...p }) => (
          <h3
            {...p}
            className={cn(
              "mt-5 mb-2 font-heading text-base leading-snug font-bold tracking-[-0.01em] text-foreground first:mt-0",
              c,
            )}
          />
        ),
        h4: ({ className: c, ...p }) => (
          <h4
            {...p}
            className={cn(
              "mt-4 mb-1.5 font-heading text-sm font-bold text-foreground first:mt-0",
              c,
            )}
          />
        ),
        h5: ({ className: c, ...p }) => (
          <h5
            {...p}
            className={cn(
              "mt-4 mb-1 font-heading text-xs font-bold uppercase tracking-wide text-muted-foreground first:mt-0",
              c,
            )}
          />
        ),
        h6: ({ className: c, ...p }) => (
          <h6
            {...p}
            className={cn(
              "mt-4 mb-1 font-heading text-xs font-bold text-muted-foreground first:mt-0",
              c,
            )}
          />
        ),
        p: ({ className: c, ...p }) => (
          <p
            {...p}
            className={cn("my-3 text-sm leading-relaxed text-foreground first:mt-0 last:mb-0", c)}
          />
        ),
        a: ({ className: c, href, ...p }) => {
          const external = typeof href === "string" && /^https?:\/\//i.test(href)
          return (
            <a
              {...p}
              href={href}
              target={external ? "_blank" : undefined}
              rel={external ? "noopener noreferrer" : undefined}
              className={cn("text-link underline underline-offset-2 hover:opacity-80", c)}
            />
          )
        },
        ul: ({ className: c, ...p }) => {
          const isTaskList = typeof c === "string" && c.includes("contains-task-list")
          return (
            <ul
              {...p}
              className={cn(
                "my-3 space-y-1 text-sm leading-relaxed text-foreground",
                isTaskList ? "list-none ps-0" : "list-disc ps-6",
                c,
              )}
            />
          )
        },
        ol: ({ className: c, ...p }) => (
          <ol
            {...p}
            className={cn(
              "my-3 list-decimal space-y-1 ps-6 text-sm leading-relaxed text-foreground",
              c,
            )}
          />
        ),
        li: ({ className: c, ...p }) => <li {...p} className={cn("[&>p]:my-1", c)} />,
        blockquote: ({ className: c, ...p }) => (
          <blockquote
            {...p}
            className={cn(
              "my-4 border-s-2 border-border ps-4 text-sm text-muted-foreground [&>p]:text-muted-foreground",
              c,
            )}
          />
        ),
        hr: ({ className: c, ...p }) => (
          <hr {...p} className={cn("my-6 border-0 border-t border-border", c)} />
        ),
        table: ({ className: c, ...p }) => (
          <div className="my-4 overflow-x-auto rounded-md border border-border">
            <table {...p} className={cn("w-full border-collapse text-start text-sm", c)} />
          </div>
        ),
        thead: ({ className: c, ...p }) => (
          <thead {...p} className={cn("border-b border-border bg-muted/50", c)} />
        ),
        tr: ({ className: c, ...p }) => (
          <tr {...p} className={cn("border-b border-border last:border-b-0", c)} />
        ),
        th: ({ className: c, ...p }) => (
          <th
            {...p}
            className={cn(
              "border-e border-border px-3 py-2 font-semibold text-foreground last:border-e-0",
              c,
            )}
          />
        ),
        td: ({ className: c, ...p }) => (
          <td
            {...p}
            className={cn("border-e border-border px-3 py-2 text-foreground last:border-e-0", c)}
          />
        ),
        pre: ({ children }) => {
          const child = React.Children.toArray(children).find((node) =>
            React.isValidElement<{ className?: string; children?: React.ReactNode }>(node),
          )
          if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
            const language = fenceLanguageFromClassName(child.props.className)
            const code = extractText(child.props.children).replace(/\n$/, "")
            const initialLines = language
              ? codeHighlights?.[markdownCodeKey(language, code)]
              : undefined
            return <MarkdownCodeFence language={language} code={code} initialLines={initialLines} />
          }
          return (
            <pre className="my-4 overflow-x-auto rounded-md border border-border bg-muted/60 p-3.5 font-mono text-[13px] leading-[22px] dark:bg-sidebar">
              {children}
            </pre>
          )
        },
        code: ({ className: c, ...p }) => (
          <code
            {...p}
            className={cn(
              "rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[13px] text-foreground",
              c,
            )}
          />
        ),
        del: ({ className: c, ...p }) => (
          <del {...p} className={cn("text-muted-foreground line-through", c)} />
        ),
        input: ({ className: c, type, checked }) => {
          if (type !== "checkbox") return null
          return (
            <input
              type="checkbox"
              checked={Boolean(checked)}
              disabled
              readOnly
              className={cn("me-2 size-3.5 align-middle accent-primary", c)}
            />
          )
        },
        img: ({ className: c, alt, ...p }) => (
          <img
            {...p}
            alt={alt ?? ""}
            loading="lazy"
            decoding="async"
            className={cn("my-4 max-w-full rounded-md border border-border", c)}
          />
        ),
      },
    })
  }, [content, codeHighlights])

  return (
    <div
      {...props}
      className={cn(
        "min-w-0 break-words px-6 py-5",
        mobileCollapsed && "max-lg:max-h-[24rem] max-lg:overflow-hidden",
        className,
      )}
    >
      {rendered}
    </div>
  )
}

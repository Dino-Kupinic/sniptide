"use client"

import { LogoMark } from "@sniptide/ui/components/logo"
import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { cn } from "@sniptide/ui/lib/utils"
import { BookOpenIcon, CodeIcon, CopyIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import dynamic from "next/dynamic"
import * as React from "react"

import { navigateTabs } from "@/components/tab-navigation"
import type { HighlightedLines } from "@/lib/highlight/types"
import { isMarkdownLanguage } from "@/lib/markdown/language"

import { CodeBlock } from "./code-block"
import { reportCopy, useCopy } from "./copy-button"
import { LanguageIconImage } from "./language-icon-image"

const MarkdownBlock = dynamic(() =>
  import("./markdown-block").then((module) => module.MarkdownBlock),
)

const panelToolClass =
  "rounded-lg inline-flex size-8 shrink-0 items-center justify-center text-foreground/75 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:bg-muted aria-pressed:text-foreground [&_svg]:size-4"

interface EmbedFile {
  name: string
  language: string
  languageInfo?: {
    name: string
    icon: string
    iconLight?: boolean
  }
  content: string
  lines?: HighlightedLines
  runs?: string
  markdownCode?: Record<string, HighlightedLines>
}

// The paste card at /<slug>/embed, filling the iframe another site puts it in: the title (linking
// to the paste in a new tab), file tabs when there is more than one file, and the code, which
// scrolls inside the frame. Links leave the frame so the host page stays where it is.
export function EmbedViewer({
  slug,
  url,
  title,
  files,
}: {
  slug: string
  url: string
  title: string
  files: EmbedFile[]
}) {
  const t = useTranslations("Paste")
  const panelId = React.useId()
  const [activeName, setActiveName] = React.useState(files[0]?.name ?? "")
  const [sourceFiles, setSourceFiles] = React.useState<Set<string>>(() => new Set())
  const { copied, copy } = useCopy()
  const active = files.find((file) => file.name === activeName) ?? files[0]
  if (!active) return null
  const isMarkdown = isMarkdownLanguage(active.language)
  const showRendered = isMarkdown && !sourceFiles.has(active.name)
  const activeTabId =
    files.length > 1
      ? `${panelId}-tab-${files.findIndex((file) => file.name === active.name)}`
      : undefined

  function toggleSource() {
    if (!active) return
    const name = active.name
    setSourceFiles((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  return (
    <div className="flex h-svh min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-background">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border pr-1.5 pl-4">
        <LanguageIconImage
          icon={active.languageInfo?.icon ?? "plaintext"}
          iconLight={active.languageInfo?.iconLight}
        />
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          title={title}
          className="min-w-0 flex-1 truncate text-sm font-medium outline-none hover:underline focus-visible:underline"
        >
          {title}
        </a>
        {isMarkdown ? (
          <button
            type="button"
            aria-label={showRendered ? t("viewSource") : t("viewRendered")}
            aria-pressed={!showRendered}
            onClick={toggleSource}
            className={panelToolClass}
          >
            {showRendered ? <CodeIcon /> : <BookOpenIcon />}
          </button>
        ) : null}
        <button
          type="button"
          aria-label={copied ? t("copied") : t("copyFileContents")}
          onClick={async () => {
            if (await copy(active.content)) reportCopy(slug)
          }}
          className={panelToolClass}
        >
          {copied ? <SuccessCheck /> : <CopyIcon />}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("openOnSniptide")}
          className={panelToolClass}
        >
          <LogoMark className="size-4" />
        </a>
      </div>

      {files.length > 1 ? (
        <div
          role="tablist"
          aria-label={t("files")}
          className="flex h-11 shrink-0 overflow-x-auto border-b border-border"
        >
          {files.map((file, index) => {
            const selected = file.name === active.name
            return (
              <button
                key={file.name}
                type="button"
                role="tab"
                id={`${panelId}-tab-${index}`}
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(event) =>
                  navigateTabs(
                    event,
                    files.map((item) => item.name),
                    file.name,
                    setActiveName,
                  )
                }
                onClick={() => setActiveName(file.name)}
                className={cn(
                  "flex shrink-0 items-center border-r border-border px-4 font-mono text-[13px] outline-none focus-visible:underline",
                  selected
                    ? "text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                    : "text-muted-foreground",
                )}
              >
                {file.name}
              </button>
            )
          })}
        </div>
      ) : null}

      {showRendered ? (
        <MarkdownBlock
          id={panelId}
          role={files.length > 1 ? "tabpanel" : "region"}
          aria-labelledby={activeTabId}
          aria-label={files.length === 1 ? active.name : undefined}
          tabIndex={0}
          content={active.content}
          codeHighlights={active.markdownCode}
          className="scrollbar-subtle min-h-0 flex-1 overflow-y-auto bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      ) : (
        <CodeBlock
          id={panelId}
          role={files.length > 1 ? "tabpanel" : "region"}
          aria-labelledby={activeTabId}
          aria-label={files.length === 1 ? active.name : undefined}
          tabIndex={0}
          content={active.content}
          highlighted={active.lines}
          runs={active.runs}
          className="scrollbar-subtle min-h-0 flex-1 overflow-y-auto bg-sidebar outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      )}
    </div>
  )
}

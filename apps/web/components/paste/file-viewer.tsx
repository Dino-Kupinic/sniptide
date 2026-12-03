"use client"

import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { cn } from "@sniptide/ui/lib/utils"
import {
  BookOpenIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  FileCodeIcon,
  PrinterIcon,
  WrapTextIcon,
} from "lucide-react"
import dynamic from "next/dynamic"
import { useLocale, useTranslations } from "next-intl"
import * as React from "react"
import { navigateTabs } from "@/components/tab-navigation"
import { byteLength, formatBytes, lineCount } from "@/lib/format"
import type { HighlightedLines } from "@/lib/highlight/types"
import { isMarkdownLanguage } from "@/lib/markdown/language"
import { CodeBlock } from "./code-block"
import { reportCopy, useCopy } from "./copy-button"
import { LanguageIconImage } from "./language-icon-image"

const MarkdownBlock = dynamic(() =>
  import("./markdown-block").then((module) => module.MarkdownBlock),
)
const SidePanelToggle = dynamic(() =>
  import("./side-panel").then((module) => module.SidePanelToggle),
)

const panelToolClass =
  "rounded-lg inline-flex size-8 shrink-0 items-center justify-center text-foreground/75 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:bg-muted aria-pressed:text-foreground [&_svg]:size-4"

interface ViewerFile {
  name: string
  language: string
  // Pre-resolved language display info so client code viewers avoid bundling the full language table.
  languageInfo?: {
    name: string
    icon: string
    iconLight?: boolean
  }
  content: string
  // Syntax-coloured lines from highlightFiles; plain code without them.
  lines?: HighlightedLines
  // Syntax-coloured fenced code blocks for Markdown files.
  markdownCode?: Record<string, HighlightedLines>
}

// The file open in the code card, for actions that live outside it (the mobile bottom bar's Copy
// code, Download in the overflow menu). The card reports its active tab here when a provider wraps
// the page.
const ActiveFileContext = React.createContext<{
  file: Pick<ViewerFile, "name" | "content"> | null
  setFile: (file: Pick<ViewerFile, "name" | "content">) => void
} | null>(null)

export function ActiveFileProvider({ children }: { children: React.ReactNode }) {
  const [file, setFile] = React.useState<Pick<ViewerFile, "name" | "content"> | null>(null)
  const value = React.useMemo(() => ({ file, setFile }), [file])
  return <ActiveFileContext.Provider value={value}>{children}</ActiveFileContext.Provider>
}

export function useActiveFile() {
  return React.useContext(ActiveFileContext)?.file ?? null
}

// Code card on the paste pages, styled like the editor's (FileTabs and its status bar): file
// tabs, icon buttons for Wrap / Raw / Download / Copy (named in tooltips), the side panel toggle,
// the code, and an optional footer. A footer leads with the open file's language and ends with
// the given text, the file count and the size, in the editor's order. `collapseAt` shows only the first lines below the lg
// breakpoint, wrapped, with a "Show full file" button, as on the mobile artboards. The collapse
// is CSS-only so the same render serves desktop and mobile. Download sits in the page's menus on
// phones, so the bar there holds Wrap, Raw and Copy.
export function FileViewer({
  slug,
  files,
  renderedBlocks,
  footer,
  collapseAt,
  rawAllowed = true,
  lineNumbers = true,
  panelToggle = false,
  printable = false,
  className,
  headerClassName,
  bodyClassName,
  footerClassName,
  phoneCard = false,
}: {
  slug: string
  files: ViewerFile[]
  // Pre-rendered server <CodeBlock> nodes (parallel to `files`) so public share pages avoid
  // serializing syntax token arrays into the client RSC payload.
  renderedBlocks?: React.ReactNode[]
  footer?: React.ReactNode
  collapseAt?: number
  rawAllowed?: boolean
  lineNumbers?: boolean
  // Shows the side panel toggle; needs a SidePanelProvider around the card and its panel.
  panelToggle?: boolean
  // Links the print view (/<slug>/print), which opens in a new tab with every file in full.
  printable?: boolean
  className?: string
  headerClassName?: string
  bodyClassName?: string
  footerClassName?: string
  // Below lg, draws the card as a white panel of the grouped canvas: no border, no footer, and no
  // file bar while the paste has one file, since the page's menu holds Raw and Download.
  phoneCard?: boolean
}) {
  const t = useTranslations("Paste")
  const locale = useLocale()
  const panelId = React.useId()
  const [activeName, setActiveName] = React.useState(files[0]?.name ?? "")
  const [sourceFiles, setSourceFiles] = React.useState<Set<string>>(() => new Set())
  const [wrap, setWrap] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const { copied, copy } = useCopy()
  const report = React.useContext(ActiveFileContext)?.setFile
  const active = files.find((file) => file.name === activeName) ?? files[0]
  React.useEffect(() => {
    if (active) report?.({ name: active.name, content: active.content })
  }, [active, report])
  if (!active) return null
  const isMarkdown = isMarkdownLanguage(active.language)
  const showRendered = isMarkdown && !sourceFiles.has(active.name)
  const activeIndex = Math.max(
    0,
    files.findIndex((file) => file.name === active.name),
  )
  const activeTabId = `${panelId}-tab-${activeIndex}`
  const serverBlock = renderedBlocks?.[activeIndex]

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

  const rawHref = `/${slug}/raw?file=${encodeURIComponent(active.name)}`
  const collapsed =
    collapseAt !== undefined && !expanded && lineCount(active.content, collapseAt) > collapseAt

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg flex min-w-0 flex-col border border-border",
        phoneCard && "max-lg:border-0 max-lg:bg-card",
        className,
      )}
    >
      <div
        className={cn(
          "flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border bg-sidebar pr-1.5",
          phoneCard && files.length === 1 && "max-lg:hidden",
          headerClassName,
        )}
      >
        <div
          role="tablist"
          aria-label={t("files")}
          className="flex h-11 min-w-0 flex-1 basis-[12rem] overflow-x-auto"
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
                aria-label={file.name}
                title={file.name}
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
                  "flex shrink-0 items-center gap-2 border-r border-border px-3.5 font-mono text-[13px] outline-none focus-visible:underline",
                  selected
                    ? "bg-background text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                    : "text-muted-foreground",
                )}
              >
                <LanguageIconImage
                  icon={file.languageInfo?.icon ?? "plaintext"}
                  iconLight={file.languageInfo?.iconLight}
                />
                <span aria-hidden="true" className="flex min-w-0 max-w-[min(24ch,36vw)]">
                  <span className="truncate">
                    {file.name.length > 24 ? file.name.slice(0, -12) : file.name}
                  </span>
                  {file.name.length > 24 ? (
                    <span className="shrink-0">{file.name.slice(-12)}</span>
                  ) : null}
                </span>
              </button>
            )
          })}
        </div>
        <div className="ml-auto flex h-11 shrink-0 items-center gap-0.5">
          {isMarkdown ? (
            <Tool label={showRendered ? t("viewSource") : t("viewRendered")}>
              <button
                type="button"
                aria-label={showRendered ? t("viewSource") : t("viewRendered")}
                aria-pressed={!showRendered}
                onClick={toggleSource}
                className={panelToolClass}
              >
                {showRendered ? <CodeIcon /> : <BookOpenIcon />}
              </button>
            </Tool>
          ) : null}
          {!showRendered ? (
            <Tool label={wrap ? t("donTWrapLines") : t("wrapLines")}>
              <button
                type="button"
                aria-label={t("wrapLines")}
                aria-pressed={wrap}
                onClick={() => setWrap(!wrap)}
                className={panelToolClass}
              >
                <WrapTextIcon />
              </button>
            </Tool>
          ) : null}
          {rawAllowed ? (
            <Tool label={t("viewRaw")}>
              <a href={rawHref} aria-label={t("viewRaw")} className={panelToolClass}>
                <FileCodeIcon />
              </a>
            </Tool>
          ) : null}
          {rawAllowed ? (
            <Tool label={t("download")}>
              <a
                href={`${rawHref}&download=1`}
                aria-label={t("downloadFile", { name: active.name })}
                className={cn(panelToolClass, "hidden lg:inline-flex")}
              >
                <DownloadIcon />
              </a>
            </Tool>
          ) : null}
          {printable ? (
            <Tool label={t("print")}>
              <a
                href={`/${slug}/print`}
                target="_blank"
                rel="noopener"
                aria-label={t("print")}
                className={cn(panelToolClass, "hidden lg:inline-flex")}
              >
                <PrinterIcon />
              </a>
            </Tool>
          ) : null}
          <Tool label={copied ? t("copied") : t("copy")}>
            <button
              type="button"
              aria-label={t("copyFileContents")}
              onClick={async () => {
                if (await copy(active.content)) reportCopy(slug)
              }}
              className={panelToolClass}
            >
              {copied ? <SuccessCheck /> : <CopyIcon />}
            </button>
          </Tool>
          <span aria-live="polite" className="sr-only">
            {copied ? t("copied") : ""}
          </span>
          {panelToggle ? <SidePanelToggle /> : null}
        </div>
      </div>

      {showRendered ? (
        <MarkdownBlock
          id={panelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          tabIndex={0}
          content={active.content}
          codeHighlights={active.markdownCode}
          mobileCollapsed={collapsed}
          className={cn(
            "min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            bodyClassName,
          )}
        />
      ) : serverBlock ? (
        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          className={cn(
            "min-h-0 flex-1 outline-none",
            wrap &&
              "[&_[data-slot=code-list]]:w-auto [&_[data-slot=code-text]]:break-words [&_[data-slot=code-text]]:whitespace-pre-wrap",
            collapsed &&
              collapseAt === 6 &&
              "[&_[data-slot=code-row]:nth-child(n+7)]:max-lg:hidden",
            bodyClassName,
          )}
        >
          {serverBlock}
        </div>
      ) : (
        <CodeBlock
          id={panelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          tabIndex={0}
          content={active.content}
          highlighted={active.lines}
          wrap={wrap}
          mobileMaxLines={collapsed ? collapseAt : undefined}
          lineNumbers={lineNumbers}
          className={cn(
            "min-h-0 flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            bodyClassName,
          )}
        />
      )}
      {collapsed ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className={cn(
            "h-11 border-t border-border text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40 lg:hidden",
            phoneCard && "h-[42px] text-[15px] font-normal text-link",
          )}
        >
          {t("showFullFile")}
        </button>
      ) : null}

      {footer ? (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs text-muted-foreground",
            phoneCard && "max-lg:hidden",
            footerClassName,
          )}
        >
          <span className="flex items-center gap-2">
            <LanguageIconImage
              icon={active.languageInfo?.icon ?? "plaintext"}
              iconLight={active.languageInfo?.iconLight}
            />
            <span className="font-medium text-foreground">
              {active.languageInfo?.name ?? active.language}
            </span>
          </span>
          <span className="tabular-nums">
            {footer} · {t("fileCount", { count: files.length })} ·{" "}
            {formatBytes(
              files.reduce((total, file) => total + byteLength(file.content), 0),
              locale,
            )}
          </span>
        </div>
      ) : null}
    </div>
  )
}

function Tool({ label, children }: { label: string; children: React.ReactElement }) {
  return (
    <span className="group/tool relative inline-flex">
      {children}
      <span
        role="tooltip"
        aria-hidden="true"
        className="pointer-events-none absolute top-full right-0 z-50 mt-1.5 rounded-md bg-foreground px-2 py-1 font-mono text-xs whitespace-nowrap text-background opacity-0 transition-opacity group-hover/tool:opacity-100 group-focus-within/tool:opacity-100"
      >
        {label}
      </span>
    </span>
  )
}

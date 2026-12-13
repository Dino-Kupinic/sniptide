"use client"

import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import { cn } from "@sniptide/ui/lib/utils"
import { CopyIcon, DownloadIcon, PrinterIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import { reportCopy, useCopy } from "./copy-button"
import { useActiveFile } from "./file-viewer"

// Raw / Print / Download / Copy on the public page, for the paste's first file. Print needs
// the slug, so a burn-after-read paste that is already gone doesn't offer it. The compact row for
// phones follows the file open in the code card when an ActiveFileProvider wraps the page.
export function ShareActions({
  slug,
  rawHref,
  content,
  compact = false,
}: {
  // Without one the copy isn't reported, as on a burn-after-read paste that is already gone.
  slug?: string
  rawHref?: string
  content?: string
  compact?: boolean
}) {
  const t = useTranslations("Paste")
  const { copied, copy } = useCopy()
  const active = useActiveFile()
  const copyCode = async () => {
    const text = compact && active ? active.content : (content ?? active?.content ?? "")
    if (text && (await copy(text)) && slug) reportCopy(slug)
  }

  if (compact) {
    const href =
      rawHref && active && slug ? `/${slug}/raw?file=${encodeURIComponent(active.name)}` : rawHref
    return (
      <div className="flex gap-2">
        {href ? (
          <>
            <a href={href} className={buttonVariants({ variant: "outline", size: "xl" })}>
              {t("raw")}
            </a>
            <a
              href={`${href}&download=1`}
              aria-label={t("downloadFile", { name: active?.name ?? "" })}
              className={cn(buttonVariants({ variant: "outline", size: "xl" }), "px-3")}
            >
              <DownloadIcon />
            </a>
          </>
        ) : null}
        <button
          type="button"
          className={cn(buttonVariants({ size: "xl" }), "min-w-0 flex-1")}
          onClick={copyCode}
        >
          {copied ? <SuccessCheck /> : <CopyIcon />}
          <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2">
      {rawHref ? (
        <a href={rawHref} className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("raw")}
        </a>
      ) : null}
      {slug ? (
        <span className="group/tool relative inline-flex">
          <a
            href={`/${slug}/print`}
            target="_blank"
            rel="noopener"
            aria-label={t("print")}
            className={buttonVariants({ variant: "outline", size: "icon-lg" })}
          >
            <PrinterIcon />
          </a>
          <span
            role="tooltip"
            aria-hidden="true"
            className="pointer-events-none absolute top-full left-1/2 z-50 mt-1.5 -translate-x-1/2 rounded-md bg-foreground px-2 py-1 font-mono text-xs whitespace-nowrap text-background opacity-0 transition-opacity group-hover/tool:opacity-100 group-focus-within/tool:opacity-100"
          >
            {t("print")}
          </span>
        </span>
      ) : null}
      {rawHref ? (
        <a
          href={`${rawHref}&download=1`}
          className={buttonVariants({ variant: "outline", size: "lg" })}
        >
          <DownloadIcon />
          {t("download")}
        </a>
      ) : null}
      <button type="button" className={buttonVariants({ size: "lg" })} onClick={copyCode}>
        {copied ? <SuccessCheck /> : <CopyIcon />}
        <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
      </button>
    </div>
  )
}

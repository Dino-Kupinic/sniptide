import { ClockIcon, EyeIcon, FlameIcon, LockIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import type * as React from "react"

import { UserAvatar } from "@/components/people/user-avatar"
import { byteLength, formatBytes, lineCount, timeAgo, timeUntil } from "@/lib/format"
import type { HighlightedLines } from "@/lib/highlight/types"
import { getLanguage } from "@/lib/pastes/languages"
import type { MarkdownView } from "@/lib/pastes/types"
import { profilePath } from "@/lib/profile-path"

import { ActiveFileProvider, FileViewer } from "./file-viewer"
import { LanguageLabel } from "./language-icon"
import { ShareActions } from "./share-actions"

export interface SharedPasteViewData {
  title: string
  author: {
    username: string

    handle?: string | null

    id: string
    image?: string | null
  }
  files: { name: string; language: string; content: string; lines?: HighlightedLines }[]
  updatedAt: number
  expiresAt: number | null
  views: number
  burnAfterRead: boolean
  allowRaw: boolean
  markdownView?: MarkdownView

  encrypted?: boolean
}

export function SharedPasteView({
  slug,
  gone = false,
  paste,
  notice,
  viewer,
  after,
}: {
  slug: string
  gone?: boolean
  paste: SharedPasteViewData

  notice?: React.ReactNode

  viewer?: React.ReactNode

  after?: React.ReactNode
}) {
  const t = useTranslations("Core")
  const locale = useLocale()
  const { files, author } = paste
  const first = files[0]
  const lines = files.reduce((count, file) => count + lineCount(file.content), 0)
  const bytes = files.reduce((size, file) => size + byteLength(file.content), 0)
  const rawAllowed = !gone && paste.allowRaw
  const rawHref =
    rawAllowed && first ? `/${slug}/raw?file=${encodeURIComponent(first.name)}` : undefined
  const expires = paste.burnAfterRead
    ? t("deletedAfterView")
    : paste.expiresAt
      ? t("expires", { time: timeUntil(paste.expiresAt, Date.now(), locale) })
      : null

  return (
    <ActiveFileProvider>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex min-w-0 flex-col gap-3 lg:gap-4">
          <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
            <UserAvatar person={author} className="size-7" />
            {author.handle ? (
              <a
                href={profilePath(author.handle)}
                className="text-foreground outline-none hover:underline focus-visible:underline"
              >
                @{author.username}
              </a>
            ) : (
              <span className="text-foreground">@{author.username}</span>
            )}
            {t("sharedTime", { time: timeAgo(paste.updatedAt, Date.now(), locale) })}
          </p>
          <h1 className="font-heading text-2xl leading-8 font-bold tracking-[-0.02em] break-words">
            {paste.title}
          </h1>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
            {first ? (
              <LanguageLabel language={first.language} className="text-foreground/80" />
            ) : null}
            <span>{t("lineSize", { count: lines, size: formatBytes(bytes, locale) })}</span>
            {expires ? (
              <span className="inline-flex items-center gap-1.5">
                {paste.burnAfterRead ? (
                  <FlameIcon className="hidden size-3.5 lg:block" />
                ) : (
                  <ClockIcon className="hidden size-3.5 lg:block" />
                )}
                {expires}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <EyeIcon className="hidden size-3.5 lg:block" />
              {t("viewCount", { count: paste.views })}
            </span>
            {paste.encrypted ? (
              <span className="inline-flex items-center gap-1.5">
                <LockIcon className="hidden size-3.5 lg:block" />
                {t("endToEndEncrypted")}
              </span>
            ) : null}
          </p>
        </div>
      </div>

      {notice}

      {viewer ?? (
        <FileViewer
          slug={slug}
          files={files.map((file) => {
            const languageInfo = getLanguage(file.language)
            return {
              ...file,
              languageInfo: {
                name: languageInfo.name,
                icon: languageInfo.icon,
                iconLight: languageInfo.iconLight,
              },
            }
          })}
          {...sharedViewerProps(!gone)}
          rawAllowed={rawAllowed}
          markdownView={paste.markdownView}
        />
      )}
      {after}

      {first ? (
        <div className="sticky bottom-0 z-20 -mx-4 mt-auto -mb-6 box-content flex h-14 flex-col justify-center border-t border-border bg-background pr-[max(1rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(1rem,env(safe-area-inset-left))] lg:hidden">
          <ShareActions
            slug={gone || paste.encrypted ? undefined : slug}
            rawHref={rawHref}
            compact
          />
        </div>
      ) : null}
    </ActiveFileProvider>
  )
}

export function sharedViewerProps(printable: boolean) {
  return { collapseAt: 6, printable, bodyClassName: "bg-sidebar" }
}

export function BurnNotice() {
  const t = useTranslations("Paste")
  return (
    <p
      role="status"
      className="flex items-start gap-3 rounded-lg border border-border px-4 py-3 text-sm text-foreground"
    >
      <FlameIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-highlight" />
      <span>{t("thisPasteWasSetToBurn")}</span>
    </p>
  )
}

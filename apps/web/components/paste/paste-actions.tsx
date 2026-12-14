"use client"

import { Button, buttonVariants } from "@sniptide/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sniptide/ui/components/dropdown-menu"
import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { toast } from "@sniptide/ui/components/toast"
import { Tooltip, TooltipContent, TooltipTrigger } from "@sniptide/ui/components/tooltip"
import { cn } from "@sniptide/ui/lib/utils"
import {
  ArrowUpRightIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisIcon,
  FileCodeIcon,
  LinkIcon,
  LogOutIcon,
  PencilIcon,
  PrinterIcon,
  ShareIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react"
import { useTranslations } from "next-intl"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"

import { withUndo } from "@/components/undo-toast"
import { track } from "@/lib/analytics"
import { runAction } from "@/lib/feedback"
import {
  leaveShare,
  restorePaste,
  restoreShare,
  setStarred,
  trashPaste,
} from "@/lib/pastes/actions"
import { keyedUrl, useKeyedUrl } from "@/lib/pastes/keyring"

import { CopyFeedbackLabel, LinkCopyContent, reportCopy, useCopy, useCopyLink } from "./copy-button"
import { usePasteExpired } from "./expiry-status"
import { useActiveFile } from "./file-viewer"

export function StarButton({
  slug,
  starred,
  className,
  variant = "outline",
}: {
  slug: string
  starred: boolean
  className?: string
  variant?: "outline" | "ghost"
}) {
  const t = useTranslations("Paste")
  const [optimistic, setOptimistic] = React.useOptimistic(starred)
  const [, startTransition] = React.useTransition()

  return (
    <Button
      type="button"
      variant={variant}
      size="icon-lg"
      aria-label={optimistic ? t("unstar") : t("star")}
      aria-pressed={optimistic}
      className={className}
      onClick={() =>
        startTransition(async () => {
          const next = !optimistic
          setOptimistic(next)
          await runAction(() => setStarred(slug, next), {
            success: next ? t("starred") : t("removedFromStarred"),
            error: t("couldnTUpdateTheStarTry"),
          })
        })
      }
    >
      <StarIcon className={cn(optimistic && "fill-highlight text-highlight")} />
    </Button>
  )
}

export function CopyLinkButton({
  url: bareUrl,
  encryptionKeyId,
  expiresAt,
  className,
}: {
  url: string
  // Set on an encrypted paste: the copied link carries the key when this browser holds it.
  encryptionKeyId?: string | null
  expiresAt: number | null
  className?: string
}) {
  const expired = usePasteExpired(expiresAt)
  const t = useTranslations("Paste")
  const url = useKeyedUrl(bareUrl, encryptionKeyId)
  const { state, props } = useCopyLink(url, () => track("share_link_copied", { from: "paste" }))

  // A split button: the left part copies the link, the right part opens it in a new tab. The two
  // halves share one fill and a hairline divider, and each presses on its own.
  return (
    <div className={cn("flex", className)}>
      <Button
        type="button"
        size="lg"
        className="rounded-r-none"
        {...props}
        disabled={expired}
        title={expired ? t("expiredSharingHelp") : undefined}
      >
        <LinkCopyContent state={state} label={t("copyLink")} icon={<LinkIcon />} />
      </Button>
      <Tooltip>
        <TooltipTrigger
          // A plain link styled as the button's right half, so it keeps the link role.
          render={
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t("openInNewTab")}
              className={buttonVariants({
                size: "icon-lg",
                className: "rounded-l-none border-l-primary-foreground/25",
              })}
            />
          }
        >
          <ArrowUpRightIcon />
        </TooltipTrigger>
        <TooltipContent side="bottom">{t("openInNewTab")}</TooltipContent>
      </Tooltip>
    </div>
  )
}

// Opens the native share sheet where there is one, otherwise copies the link. `icon` is the
// mobile header's version for people who can't open the owner's Share dialog.
export function useNativeShare(url: string, title: string, from: string) {
  const { copied, copy } = useCopy()
  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ url, title })
        return
      } catch (error) {
        // Dismissed: nothing more to do. Unsupported for this payload: fall back to copying.
        if (error instanceof DOMException && error.name === "AbortError") return
      }
    }
    track("share_link_copied", { from })
    await copy(url)
  }
  return { copied, share }
}

export function ShareButton({
  expiresAt,
  url: bareUrl,
  encryptionKeyId,
  title,
  variant = "ghost",
  className,
}: {
  url: string
  encryptionKeyId?: string | null
  title: string
  expiresAt: number | null
  variant?: "ghost" | "outline"
  className?: string
}) {
  const expired = usePasteExpired(expiresAt)
  const t = useTranslations("Paste")
  const url = useKeyedUrl(bareUrl, encryptionKeyId)
  const { copied, share } = useNativeShare(url, title, "share_button")
  return (
    <Button
      type="button"
      variant={variant}
      size={variant === "outline" ? "xl" : "icon-lg"}
      aria-label={copied ? t("linkCopied") : t("share")}
      className={className}
      disabled={expired}
      title={expired ? t("expiredSharingHelp") : undefined}
      onClick={share}
    >
      {copied ? <SuccessCheck /> : <ShareIcon />}
    </Button>
  )
}

// The mobile bottom bar's primary action: copies the file open in the code card.
export function CopyCodeButton({ slug, className }: { slug: string; className?: string }) {
  const t = useTranslations("Paste")
  const file = useActiveFile()
  const { copied, copy } = useCopy()
  return (
    <Button
      type="button"
      size="xl"
      className={className}
      disabled={!file}
      onClick={async () => {
        if (file && (await copy(file.content))) reportCopy(slug)
      }}
    >
      {copied ? <SuccessCheck /> : <CopyIcon />}
      <CopyFeedbackLabel copied={copied} label={t("copyCode")} copiedLabel={t("copied")} />
    </Button>
  )
}

// Drops a paste someone shared with the viewer from their list, then goes back to it.
export function LeaveShareButton({
  slug,
  title,
  className,
}: {
  slug: string
  title: string
  className?: string
}) {
  const t = useTranslations("Paste")
  const feedbackT = useTranslations("Core")
  const router = useRouter()
  const [pending, startTransition] = React.useTransition()

  return (
    <Button
      type="button"
      variant="outline"
      className={className}
      loading={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await withUndo(() => leaveShare(slug), {
            labels: { undo: feedbackT("undo"), error: feedbackT("undoError") },
            error: t("couldnTRemoveItFromYour"),
            message: t("removedFromList", { title }),
            undo: () => restoreShare(slug),
            onUndone: () => router.push(`/pastes/${slug}`),
          })
          if (result.ok) router.push("/shared")
        })
      }
    >
      {t("removeFromMyList")}
    </Button>
  )
}

export function PasteOverflowMenu({
  expiresAt,
  slug,
  title,
  canTrash,
  canLeave,
  canEdit = false,
  rawAllowed,
  url,
  encryptionKeyId,
  className,
}: {
  slug: string
  title: string
  // Set on an encrypted paste, which has no copy to duplicate and no print page.
  encryptionKeyId?: string | null
  canTrash: boolean
  expiresAt: number | null
  // Shared with the viewer, so they can drop it from Shared with me.
  canLeave?: boolean
  // Leads to the editor, which the phone's bottom bar leaves to Share and Copy code.
  canEdit?: boolean
  // View raw and Download, for the file open in the code card.
  rawAllowed?: boolean
  url: string
  className?: string
}) {
  const t = useTranslations("Paste")
  const feedbackT = useTranslations("Core")
  const router = useRouter()
  const file = useActiveFile()
  const { copy } = useCopy()
  const expired = usePasteExpired(expiresAt)
  const rawHref =
    rawAllowed && file ? `/${slug}/raw?file=${encodeURIComponent(file.name)}` : undefined

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("moreActions")}
        className={cn(
          "rounded-lg inline-flex size-10 items-center justify-center outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/40",
          className,
        )}
      >
        <EllipsisIcon strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canEdit ? (
          <DropdownMenuItem render={<Link href={`/pastes/${slug}/edit`} />}>
            <PencilIcon />
            {t("edit")}
          </DropdownMenuItem>
        ) : null}
        {encryptionKeyId ? null : (
          <DropdownMenuItem render={<Link href={`/new?from=${slug}`} />}>
            <CopyIcon />
            {t("duplicate")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          disabled={expired}
          title={expired ? t("expiredSharingHelp") : undefined}
          onClick={async () => {
            if (expired) return
            track("share_link_copied", { from: "overflow_menu" })
            if (await copy(keyedUrl(url, encryptionKeyId))) toast.success(t("linkCopied"))
          }}
        >
          <LinkIcon />
          {t("copyLink")}
        </DropdownMenuItem>
        {rawHref && file ? (
          <>
            <DropdownMenuItem render={<a href={rawHref} />}>
              <FileCodeIcon />
              {t("viewRaw")}
            </DropdownMenuItem>
            <DropdownMenuItem render={<a href={`${rawHref}&download=1`} />}>
              <DownloadIcon />
              {t("downloadFile", { name: file.name })}
            </DropdownMenuItem>
          </>
        ) : null}
        {encryptionKeyId ? null : (
          <DropdownMenuItem render={<a href={`/${slug}/print`} target="_blank" rel="noopener" />}>
            <PrinterIcon />
            {t("print")}
          </DropdownMenuItem>
        )}
        {canLeave ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={async () => {
                const result = await withUndo(() => leaveShare(slug), {
                  labels: { undo: feedbackT("undo"), error: feedbackT("undoError") },
                  error: t("couldnTRemoveItFromYour"),
                  message: t("removedFromList", { title }),
                  undo: () => restoreShare(slug),
                  onUndone: () => router.push(`/pastes/${slug}`),
                })
                if (result.ok) router.push("/shared")
              }}
            >
              <LogOutIcon />
              {t("removeFromMyList")}
            </DropdownMenuItem>
          </>
        ) : null}
        {canTrash ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={async () => {
                const result = await withUndo(() => trashPaste(slug), {
                  labels: { undo: feedbackT("undo"), error: feedbackT("undoError") },
                  error: t("couldnTMoveThePasteTo"),
                  message: t("movedToTrash", { title }),
                  undo: () => restorePaste(slug),
                  onUndone: () => router.push(`/pastes/${slug}`),
                })
                if (result.ok) router.push("/pastes")
              }}
            >
              <Trash2Icon />
              {t("moveToTrash")}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

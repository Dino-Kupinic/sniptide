"use client"

import { Avatar, AvatarFallback, AvatarImage } from "@sniptide/ui/components/avatar"
import { Button } from "@sniptide/ui/components/button"
import { Checkbox } from "@sniptide/ui/components/checkbox"
import { FormError } from "@sniptide/ui/components/form-error"
import { Input } from "@sniptide/ui/components/input"
import { Label } from "@sniptide/ui/components/label"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTrigger,
} from "@sniptide/ui/components/sheet"
import { Skeleton } from "@sniptide/ui/components/skeleton"
import { Spinner } from "@sniptide/ui/components/spinner"
import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { cn } from "@sniptide/ui/lib/utils"
import { ArrowUpRightIcon, DownloadIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"

import { formatBytes, formatDate } from "@/lib/format"
import { type ImportableResult, listImportable } from "@/lib/integrations/actions"
import type { ImportSummary } from "@/lib/integrations/types"
import { importPaste, type ImportPreview, previewImport } from "@/lib/pastes/actions"

// Same shape the server accepts: a gist URL or its id, so reading can start as soon as one is
// pasted.
const GIST_LINK = /[0-9a-f]{20,40}\/?(?:#.*)?$/i
const MAX_FILES = 10
const READ_DELAY = 600

type Step = "link" | "reading" | "files"

// What's selected by default: the files that can be imported, in order, until the paste is full.
function defaultSelection(gist: ImportPreview) {
  const selected = new Set<string>()
  let total = 0
  for (const file of gist.files) {
    if (file.skipped || selected.size >= MAX_FILES || total + file.size > gist.limitBytes) continue
    selected.add(file.name)
    total += file.size
  }
  return selected
}

const shortLink = (link: string) => link.trim().replace(/^https?:\/\//i, "")

// Disabled looks the same for both footer buttons, as in the design: a flat grey button that stays
// level with Cancel instead of dropping onto its edge.
const footerButton =
  "px-3.5 disabled:translate-y-0 disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"

// The import sheet. The caller owns `open`, so the Import gist buttons and the sidebar's More menu
// can open the same one; `children` is where a trigger goes when the sheet has its own.
export function ImportGistSheet({
  open,
  onOpenChange,
  side = "right",
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Phones open it from the bottom, like the other mobile sheets.
  side?: "right" | "bottom"
  children?: React.ReactNode
}) {
  const t = useTranslations("Workspace")
  const router = useRouter()
  const [step, setStep] = React.useState<Step>("link")
  const [link, setLink] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [gist, setGist] = React.useState<ImportPreview | null>(null)
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [busy, setBusy] = React.useState<"import" | "editor" | null>(null)
  const [importError, setImportError] = React.useState<string | null>(null)

  const inputRef = React.useRef<HTMLInputElement>(null)
  // Reads that were started and then superseded (or the sheet closed) are ignored when they land.
  const attempt = React.useRef(0)
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  function reset() {
    attempt.current++
    clearTimeout(timer.current)
    setStep("link")
    setLink("")
    setError(null)
    setGist(null)
    setSelected(new Set())
    setBusy(null)
    setImportError(null)
  }

  async function read(value: string) {
    clearTimeout(timer.current)
    const current = ++attempt.current
    setError(null)
    setStep("reading")

    const result = await previewImport("github", value).catch(() => null)
    if (current !== attempt.current) return
    if (!result?.ok) {
      setError(result?.error ?? t("something_went_wrong_try_again"))
      setStep("link")
      return
    }
    setGist(result.item)
    setSelected(defaultSelection(result.item))
    setStep("files")
  }

  // Closing also forgets the gist, so the next opening starts at the link again. That matters when
  // the sheet outlives the page it was opened from, as it does in the sidebar.
  function close() {
    onOpenChange(false)
    reset()
  }

  const chosen = gist ? gist.files.filter((file) => selected.has(file.name)) : []
  const importVisibility = chosen.some((file) => file.sensitive)
    ? "private"
    : gist?.defaults.visibility
  const chosenBytes = chosen.reduce((sum, file) => sum + file.size, 0)
  const overLimit = gist ? chosenBytes > gist.limitBytes : false
  const canImport = step === "files" && chosen.length > 0 && !overLimit && busy === null

  // Saves the paste now, then opens it.
  async function importNow() {
    if (!gist || !canImport) return
    setBusy("import")
    setImportError(null)
    const result = await importPaste({
      provider: "github",
      id: gist.id,
      files: chosen.map((file) => file.name),
      visibility: importVisibility,
      expiry: gist.defaults.expiry,
    }).catch(() => null)
    if (!result?.ok) {
      setImportError(result?.error ?? t("something_went_wrong_try_again"))
      setBusy(null)
      return
    }
    close()
    router.push(`/pastes/${result.slug}`)
  }

  // Nothing is saved: the new paste page reads the chosen files and fills in the editor.
  function openInEditor() {
    if (!gist || !canImport) return
    setBusy("editor")
    const params = new URLSearchParams({ gist: gist.id })
    for (const file of chosen) params.append("file", file.name)
    close()
    router.push(`/new?${params}`)
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        reset()
      }}
    >
      {children}
      <SheetContent
        side={side}
        className={side === "right" ? "w-[400px] max-w-full" : undefined}
        initialFocus={inputRef}
      >
        <SheetHeader
          title={t("import_a_gist")}
          closeLabel={t("close")}
          className={cn("border-b border-border pb-3", side === "right" && "pt-3 pl-6")}
        />
        <SheetDescription className="sr-only">
          {t("copy_files_from_a_public_github_gist_into")}
        </SheetDescription>

        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto",
            side === "bottom" ? "px-4 py-4" : "p-6",
          )}
        >
          {step === "files" && gist ? (
            <FilesStep
              link={link}
              gist={gist}
              selected={selected}
              onSelect={(name, checked) =>
                setSelected((previous) => {
                  const next = new Set(previous)
                  if (checked) next.add(name)
                  else next.delete(name)
                  return next
                })
              }
              chosenBytes={chosenBytes}
              overLimit={overLimit}
              error={importError}
              visibility={importVisibility ?? "private"}
            />
          ) : step === "reading" ? (
            <ReadingStep link={link} />
          ) : (
            <form
              className="flex flex-col gap-2.5"
              onSubmit={(event) => {
                event.preventDefault()
                if (GIST_LINK.test(link.trim())) void read(link)
                else setError(t("paste_a_gist_link_like_gistgithubcomyou1a2b3c"))
              }}
            >
              <Label htmlFor="gist-link">{t("gist_link")}</Label>
              <Input
                ref={inputRef}
                id="gist-link"
                name="gist"
                value={link}
                onChange={(event) => {
                  const value = event.target.value
                  setLink(value)
                  setError(null)
                  clearTimeout(timer.current)
                  if (!GIST_LINK.test(value.trim())) return
                  // A paste is a finished link; typing waits for a pause.
                  const pasted = (event.nativeEvent as InputEvent).inputType === "insertFromPaste"
                  if (pasted) void read(value)
                  else timer.current = setTimeout(() => void read(value), READ_DELAY)
                }}
                placeholder="gist.github.com/you/1a2b3c…"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "gist-link-error" : undefined}
                className="font-mono text-base lg:text-xs"
              />
              <FormError
                id="gist-link-error"
                variant="inline"
                message={error}
                className="text-xs leading-4"
              />
            </form>
          )}
          {step === "link" ? (
            <OwnGists
              onPick={(id) => {
                const value = `gist.github.com/${id}`
                setLink(value)
                void read(value)
              }}
            />
          ) : null}
        </div>

        {/* The actions wrap under Cancel when a narrow screen or a long translation can't fit them. */}
        <div
          className={cn(
            "flex min-h-16 shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-3 border-t py-4",
            side === "bottom" ? "px-4" : "px-6",
          )}
        >
          <SheetClose
            render={
              <Button
                type="button"
                variant="ghost"
                className="mr-auto px-0 text-muted-foreground hover:bg-transparent hover:text-foreground"
              />
            }
          >
            {t("cancel")}
          </SheetClose>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              className={footerButton}
              disabled={!canImport && busy !== "import"}
              loading={busy === "import"}
              onClick={importNow}
            >
              {busy === "import" ? t("importing") : t("import_now")}
            </Button>
            <Button
              type="button"
              className={footerButton}
              disabled={!canImport}
              onClick={openInEditor}
            >
              {t("open_in_editor")}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}

// The "Import gist" button of the list pages and the dashboard.
// `compact` is the phone's version next to a page title: a 40px icon button whose sheet opens
// from the bottom.
export function ImportGistButton({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("Workspace")
  const [open, setOpen] = React.useState(false)

  return (
    <ImportGistSheet open={open} onOpenChange={setOpen} side={compact ? "bottom" : "right"}>
      {compact ? (
        <SheetTrigger
          render={
            <Button
              variant="outline"
              size="xl"
              aria-label={t("import_gist")}
              className="w-10 px-0"
            />
          }
        >
          <DownloadIcon />
        </SheetTrigger>
      ) : (
        <SheetTrigger render={<Button variant="outline" size="lg" />}>
          <DownloadIcon />
          {t("import_gist")}
        </SheetTrigger>
      )}
    </ImportGistSheet>
  )
}

// The connected GitHub account's gists, so one can be picked instead of pasting its link. Without
// a connection it points to where GitHub gets connected, and it shows nothing on a server that
// can't connect GitHub.
function OwnGists({ onPick }: { onPick: (id: string) => void }) {
  const t = useTranslations("Workspace")
  const locale = useLocale()
  const [gists, setGists] = React.useState<ImportSummary[]>([])
  const [state, setState] = React.useState<ImportableResult | null>(null)
  const [loading, setLoading] = React.useState(false)

  const load = React.useCallback(async (page: number) => {
    setLoading(true)
    const result = await listImportable("github", page).catch(() => null)
    setLoading(false)
    if (!result) return
    setState(result)
    if (result.ok && result.connected)
      setGists((previous) => (page === 1 ? result.items : [...previous, ...result.items]))
  }, [])

  React.useEffect(() => {
    void load(1)
  }, [load])

  if (!state) return null
  if (!state.ok)
    return <FormError variant="inline" message={state.error} className="text-xs leading-4" />
  if (!state.connected) {
    return state.available ? (
      <p className="text-xs leading-4 text-muted-foreground">
        {t.rich("connect_github_to_pick", {
          link: (chunks) => (
            <Link
              href="/settings?tab=integrations"
              className="text-link underline-offset-2 hover:underline"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    ) : null
  }

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-[13px] leading-[18px] font-medium">{t("your_gists")}</h3>
      {gists.length === 0 ? (
        <p className="text-xs leading-4 text-muted-foreground">{t("no_gists")}</p>
      ) : (
        <ul className="overflow-hidden rounded-lg flex flex-col border">
          {gists.map((gist) => (
            <li key={gist.id} className="border-b last:border-b-0">
              <button
                type="button"
                onClick={() => onPick(gist.id)}
                className="flex min-h-11 w-full flex-col gap-0.5 px-3 py-2.5 text-left outline-none hover:bg-muted/40 focus-visible:bg-muted"
              >
                <span className="w-full truncate text-[13px] leading-[18px] font-medium">
                  {gist.title}
                </span>
                <span className="text-xs leading-4 text-muted-foreground">
                  {t("gist_summary", {
                    files: gist.files,
                    visibility: gist.public ? t("public") : t("secret"),
                    updated: gist.updatedAt ? formatDate(Date.parse(gist.updatedAt), locale) : "",
                  })}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.nextPage ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start max-lg:h-10"
          loading={loading}
          onClick={() => load(state.nextPage ?? 1)}
        >
          {t("show_more")}
        </Button>
      ) : null}
    </div>
  )
}

function LinkBox({ link, status }: { link: string; status: "reading" | "read" }) {
  return (
    <div className="rounded-lg flex h-10 shrink-0 items-center justify-between gap-3 border px-3">
      <span className="truncate font-mono text-xs leading-4">{shortLink(link)}</span>
      {status === "reading" ? (
        <Spinner className="text-primary" />
      ) : (
        <SuccessCheck className="text-[#1F8A4C]" />
      )}
    </div>
  )
}

function ReadingStep({ link }: { link: string }) {
  const t = useTranslations("Workspace")
  return (
    <>
      <LinkBox link={link} status="reading" />
      <p role="status" className="sr-only">
        {t("reading_the_gist")}
      </p>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-5 w-[220px]" />
        <Skeleton className="h-3 w-40" />
      </div>
      <div className="overflow-hidden rounded-lg flex flex-col border">
        {[150, 120, 90].map((width) => (
          <div key={width} className="flex h-11 items-center gap-3 border-b px-3 last:border-b-0">
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className="h-3" style={{ width }} />
          </div>
        ))}
      </div>
    </>
  )
}

function FilesStep({
  link,
  gist,
  selected,
  onSelect,
  chosenBytes,
  overLimit,
  error,
  visibility,
}: {
  link: string
  gist: ImportPreview
  selected: Set<string>
  onSelect: (name: string, checked: boolean) => void
  chosenBytes: number
  overLimit: boolean
  error: string | null
  visibility: "private" | "unlisted" | "public"
}) {
  const locale = useLocale()
  const t = useTranslations("Workspace")
  const { owner } = gist
  const expiryLabels = {
    "1h": t("1_hour"),
    "1d": t("1_day"),
    "1w": t("1_week"),
    "1m": t("1_month"),
    "1y": t("1_year"),
    never: t("never"),
  }

  return (
    <>
      <LinkBox link={link} status="read" />
      <div className="flex flex-col gap-2">
        <h3 className="line-clamp-2 text-lg leading-6 font-semibold tracking-[-0.01em]">
          {gist.title}
        </h3>
        {owner ? (
          <a
            href={owner.url}
            target="_blank"
            rel="noreferrer"
            className="group flex w-fit max-w-full items-center gap-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <Avatar className="size-5 text-[11px]">
              {owner.avatarUrl ? <AvatarImage src={owner.avatarUrl} alt="" /> : null}
              <AvatarFallback>{owner.login.slice(0, 1).toUpperCase()}</AvatarFallback>
            </Avatar>
            <span className="truncate text-sm leading-5 font-medium group-hover:underline">
              {owner.login}
            </span>
            <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="sr-only">{t("opens_github_in_a_new_tab")}</span>
          </a>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[13px] leading-[18px] font-medium">{t("files")}</span>
          <span className="text-xs leading-4 text-muted-foreground" aria-live="polite">
            {t("files_selected", { selected: selected.size, total: gist.files.length })}
          </span>
        </div>
        <ul className="overflow-hidden rounded-lg flex flex-col border">
          {gist.files.map((file, index) => {
            const checked = selected.has(file.name)
            const disabled = Boolean(file.skipped) || (!checked && selected.size >= MAX_FILES)
            return (
              <li key={file.name} className="border-b last:border-b-0">
                <label
                  htmlFor={`gist-file-${index}`}
                  className={`flex min-h-11 items-center gap-3 px-3 py-2.5 ${
                    file.skipped ? "bg-muted/40" : "cursor-pointer hover:bg-muted/40"
                  }`}
                >
                  <Checkbox
                    id={`gist-file-${index}`}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(next) => onSelect(file.name, next)}
                    aria-label={file.name}
                  />
                  <span className="flex min-w-0 grow flex-col gap-0.5">
                    <span
                      className={`truncate font-mono text-[13px] leading-[18px] ${
                        file.skipped ? "text-muted-foreground/70" : ""
                      }`}
                    >
                      {file.name}
                    </span>
                    {file.skipped ? (
                      <span className="text-xs leading-4 text-muted-foreground">
                        {file.skipped}
                      </span>
                    ) : null}
                  </span>
                  <span className="w-14 shrink-0 text-right text-xs leading-4 text-muted-foreground">
                    {formatBytes(file.size, locale)}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
        <p
          className={`text-xs leading-4 ${overLimit ? "text-destructive" : "text-muted-foreground"}`}
          aria-live="polite"
        >
          {t("bytes_of_limit", { size: formatBytes(chosenBytes, locale), limit: gist.limitLabel })}
        </p>
      </div>

      <FormError variant="inline" message={error} className="text-xs leading-4" />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {t("visibility")} · {t(visibility)}. {t("expires_after")} ·{" "}
        {expiryLabels[gist.defaults.expiry]}.
      </p>
    </>
  )
}

"use client"

import { Input } from "@sniptide/ui/components/input"
import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { Textarea } from "@sniptide/ui/components/textarea"
import { useTranslations } from "next-intl"
import * as React from "react"

import { CopyButton } from "@/components/paste/copy-button"
import { FIRST_PASTE_FILE, type PasteDefaults } from "@/lib/onboarding"
import { savePaste } from "@/lib/pastes/actions"

import { StepActions, StepHeading } from "./step-parts"

export interface FirstPaste {
  slug: string
  title: string
}

export function FirstPasteStep({
  headingRef,
  defaults,
  shareOrigin,
  saved,
  onSaved,
  onBack,
  onDone,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  defaults: PasteDefaults
  shareOrigin: string
  saved: FirstPaste | null
  onSaved: (paste: FirstPaste) => void
  onBack: () => void
  onDone: (saved: FirstPaste | null) => void
}) {
  const t = useTranslations("Onboarding")
  const tPaste = useTranslations("Paste")
  const [title, setTitle] = React.useState(() => t("firstPaste.sampleTitle"))
  const [fileName, setFileName] = React.useState(FIRST_PASTE_FILE)
  const [content, setContent] = React.useState(() => t("firstPaste.sampleContent"))
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  async function create() {
    setPending(true)
    setError(null)
    const result = await savePaste({
      title,
      description: "",
      files: [{ name: fileName, content }],
      visibility: defaults.visibility,
      expiry: defaults.expiry,
      slug: "",
      collection: null,
      password: null,
      burnAfterRead: false,
    }).catch(() => null)
    setPending(false)
    if (!result?.ok) return setError(result?.error ?? t("saveFailed"))
    onSaved({ slug: result.slug, title: title.trim() })
  }

  const heading = (
    <StepHeading
      headingRef={headingRef}
      title={t("firstPaste.title")}
      subtitle={t(saved ? "firstPaste.savedHint" : "firstPaste.subtitle")}
    />
  )

  if (saved) {
    const url = `${shareOrigin}/${saved.slug}`
    return (
      <form
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault()
          onDone(saved)
        }}
      >
        {heading}
        <div className="flex flex-col gap-3">
          <p
            role="status"
            className="flex items-center gap-2 text-sm leading-5 font-medium text-foreground"
          >
            <SuccessCheck className="text-highlight" />
            {t("firstPaste.saved", { title: saved.title })}
          </p>
          <div className="rounded-lg flex min-w-0 flex-col gap-3 border border-border bg-muted p-3 sm:flex-row sm:items-center sm:py-2 sm:pe-2">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="min-w-0 flex-1 font-mono text-[13px] leading-5 text-link underline-offset-4 [overflow-wrap:anywhere] hover:underline"
            >
              {url}
            </a>
            <CopyButton variant="default" text={url} />
          </div>
        </div>
        <StepActions
          pending={false}
          canContinue
          onBack={onBack}
          backLabel={t("back")}
          continueLabel={t("continue")}
          skipLabel={t("skip")}
        />
      </form>
    )
  }

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}
    >
      {heading}

      <div className="flex flex-col gap-2">
        <label htmlFor="first-paste-title" className="text-sm leading-5 font-medium">
          {t("firstPaste.titleLabel")}
        </label>
        <Input
          id="first-paste-title"
          value={title}
          maxLength={120}
          disabled={pending}
          onChange={(event) => setTitle(event.target.value)}
        />
      </div>

      <div className="rounded-lg flex flex-col overflow-hidden border border-input focus-within:border-primary">
        <div className="flex h-10 items-center border-b border-border bg-muted px-1">
          <input
            aria-label={t("firstPaste.fileNameLabel")}
            value={fileName}
            maxLength={120}
            disabled={pending}
            spellCheck={false}
            onChange={(event) => setFileName(event.target.value)}
            className="rounded-md h-8 w-full min-w-0 bg-transparent px-2 font-mono text-[13px] outline-none focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/40"
          />
        </div>
        <Textarea
          aria-label={t("firstPaste.contentLabel")}
          value={content}
          rows={7}
          disabled={pending}
          spellCheck={false}
          onChange={(event) => setContent(event.target.value)}
          className="rounded-none resize-none border-0 font-mono text-[13px] leading-5 focus-visible:border-0"
        />
      </div>

      <p className="text-sm leading-5 text-muted-foreground">
        {t("firstPaste.savesAs", {
          visibility: tPaste(defaults.visibility),
          expiry: tPaste("expiryLong", { value: defaults.expiry }),
          never: defaults.expiry === "never" ? "yes" : "no",
        })}
      </p>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <StepActions
        pending={pending}
        canContinue={title.trim() !== "" && content.trim() !== "" && fileName.trim() !== ""}
        onBack={onBack}
        onSkip={() => onDone(null)}
        backLabel={t("back")}
        continueLabel={t("firstPaste.save")}
        skipLabel={t("skip")}
      />
    </form>
  )
}

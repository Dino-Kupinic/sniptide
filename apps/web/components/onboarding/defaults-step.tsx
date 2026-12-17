"use client"

import { StepSlider } from "@sniptide/ui/components/step-slider"
import { GlobeIcon, LinkIcon, LockIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import type * as React from "react"

import type { PasteDefaults } from "@/lib/onboarding"
import { EXPIRIES, type Visibility } from "@/lib/pastes/types"

import { choiceCardClass, RadioMark, StepActions, StepHeading } from "./step-parts"

const VISIBILITY_ORDER: readonly Visibility[] = ["private", "unlisted", "public"]

const VISIBILITY_ICONS: Record<Visibility, React.ComponentType<{ className?: string }>> = {
  private: LockIcon,
  unlisted: LinkIcon,
  public: GlobeIcon,
}

export function DefaultsStep({
  headingRef,
  value,
  pending,
  onChange,
  onBack,
  onSkip,
  onSubmit,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  value: PasteDefaults
  pending: boolean
  onChange: (value: PasteDefaults) => void
  onBack: () => void
  onSkip: () => void
  onSubmit: () => void
}) {
  const t = useTranslations("Onboarding")
  const tPaste = useTranslations("Paste")

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <StepHeading
        headingRef={headingRef}
        title={t("defaults.title")}
        subtitle={t("defaults.subtitle")}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm leading-5 font-medium">
          {t("defaults.visibilityLabel")}
        </legend>
        {VISIBILITY_ORDER.map((visibility) => {
          const Icon = VISIBILITY_ICONS[visibility]
          return (
            <label key={visibility} className={choiceCardClass}>
              <Icon className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span>{tPaste(visibility)}</span>
                <span className="font-normal text-muted-foreground">
                  {tPaste("visibilityHelp", { value: visibility })}
                </span>
              </span>
              <input
                type="radio"
                name="default_visibility"
                value={visibility}
                checked={value.visibility === visibility}
                disabled={pending && value.visibility !== visibility}
                onChange={() => onChange({ ...value, visibility })}
                className="peer sr-only"
              />
              <RadioMark />
            </label>
          )
        })}
      </fieldset>

      <div className="flex flex-col gap-2">
        <span id="default-expiry-label" className="text-sm leading-5 font-medium">
          {tPaste("expiresAfter")}
        </span>
        <StepSlider
          aria-labelledby="default-expiry-label"
          value={value.expiry}
          disabled={pending}
          onValueChange={(expiry) => onChange({ ...value, expiry })}
          options={EXPIRIES.map((expiry) => ({
            value: expiry,
            label: tPaste("expiryLong", { value: expiry }),
          }))}
        />
      </div>

      <StepActions
        pending={pending}
        canContinue
        onBack={onBack}
        onSkip={onSkip}
        backLabel={t("back")}
        continueLabel={t("continue")}
        skipLabel={t("skip")}
      />
    </form>
  )
}

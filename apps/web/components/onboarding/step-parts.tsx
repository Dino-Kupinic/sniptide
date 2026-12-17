"use client"

import { Button } from "@sniptide/ui/components/button"
import { cn } from "@sniptide/ui/lib/utils"
import { ArrowLeftIcon } from "lucide-react"
import type * as React from "react"

export const choiceCardClass = cn(
  "rounded-lg flex min-h-12 min-w-0 cursor-pointer items-center gap-3 border border-border bg-background px-4 py-3 text-sm leading-5 font-medium transition-colors hover:bg-muted",
  "has-checked:border-primary has-checked:bg-muted has-checked:ring-1 has-checked:ring-primary",
  "has-focus-visible:ring-3 has-focus-visible:ring-ring/30",
  "has-disabled:cursor-default has-disabled:hover:bg-background has-[:disabled:checked]:hover:bg-muted",
)

export function RadioMark() {
  return (
    <span
      aria-hidden
      className="rounded-sm size-4 shrink-0 border border-input bg-background peer-checked:border-[5px] peer-checked:border-primary"
    />
  )
}

export function StepHeading({
  headingRef,
  title,
  subtitle,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  title: string
  subtitle: string
}) {
  return (
    <div className="flex flex-col gap-2">
      <h1
        id="onboarding-title"
        ref={headingRef}
        tabIndex={-1}
        className="font-heading text-[30px] leading-9 font-bold tracking-[-0.02em] outline-none"
      >
        {title}
      </h1>
      <p className="text-base leading-[26px] text-muted-foreground">{subtitle}</p>
    </div>
  )
}

export function StepActions({
  pending,
  canContinue,
  onBack,
  onSkip,
  backLabel,
  continueLabel,
  skipLabel,
}: {
  pending: boolean
  canContinue: boolean
  onBack?: () => void
  onSkip?: () => void
  backLabel?: string
  continueLabel: string
  skipLabel: string
}) {
  return (
    <div className="flex items-center gap-2 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:min-h-14 max-lg:border-t max-lg:border-border max-lg:bg-background max-lg:px-4 max-lg:pt-2 max-lg:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      {onBack ? (
        <Button
          type="button"
          variant="ghost"
          size="lg"
          className="max-lg:h-10"
          disabled={pending}
          onClick={onBack}
        >
          <ArrowLeftIcon />
          {backLabel}
        </Button>
      ) : null}
      <div className="ms-auto flex items-center gap-2">
        {onSkip ? (
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="max-lg:h-10"
            disabled={pending}
            onClick={onSkip}
          >
            {skipLabel}
          </Button>
        ) : null}
        <Button
          type="submit"
          size="lg"
          className="max-lg:h-[38px]"
          loading={pending}
          disabled={!canContinue}
        >
          {continueLabel}
        </Button>
      </div>
    </div>
  )
}

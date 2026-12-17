"use client"

import { Button } from "@sniptide/ui/components/button"
import { Checkbox } from "@sniptide/ui/components/checkbox"
import { Logo } from "@sniptide/ui/components/logo"
import { cn } from "@sniptide/ui/lib/utils"
import { BotIcon, CompassIcon, ServerIcon, Share2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import * as React from "react"

import { LifeField } from "@/components/auth/life-field"
import { track } from "@/lib/analytics"
import type { ProductEmailOffer } from "@/lib/broadcasts/subscription"
import {
  type AgentClient,
  ONBOARDING_STEPS,
  type OnboardingStep,
  onboardingStepNumber,
  type PasteDefaults,
  SIGNUP_SOURCES,
  type SignupSource,
  USE_CASES,
  type UseCase,
} from "@/lib/onboarding"
import {
  optInToProductEmails,
  savePasteDefaults,
  saveSignupSource,
  saveUseCase,
} from "@/lib/onboarding-actions"

import { AgentStep } from "./agent-step"
import { DefaultsStep } from "./defaults-step"
import { type FirstPaste, FirstPasteStep } from "./first-paste-step"
import { choiceCardClass, RadioMark, StepActions, StepHeading } from "./step-parts"

const USE_CASE_ICONS: Record<UseCase, React.ComponentType<{ className?: string }>> = {
  agents: BotIcon,
  sharing: Share2Icon,
  team: ServerIcon,
  exploring: CompassIcon,
}

export function WelcomeWizard({
  origin,
  shareOrigin,
  initialDefaults,
  initialStep,
  initialSource,
  initialUseCase,
  offerProductEmails = null,
}: {
  origin: string
  shareOrigin: string
  initialDefaults: PasteDefaults
  initialStep: OnboardingStep
  initialSource: SignupSource | null
  initialUseCase: UseCase | null
  offerProductEmails?: ProductEmailOffer | null
}) {
  const t = useTranslations("Onboarding")
  const router = useRouter()
  const [step, setStep] = React.useState<OnboardingStep>(initialStep)
  const [source, setSource] = React.useState<SignupSource | null>(initialSource)
  const [useCase, setUseCase] = React.useState<UseCase | null>(initialUseCase)
  const [client, setClient] = React.useState<AgentClient>("claude_code")
  const [copied, setCopied] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [productEmails, setProductEmails] = React.useState(false)
  const [defaults, setDefaults] = React.useState<PasteDefaults>(initialDefaults)
  const [firstPaste, setFirstPaste] = React.useState<FirstPaste | null>(null)
  const optedIn = React.useRef(false)

  const sourceSaved = React.useRef(initialSource !== null || initialStep !== "source")

  const stepNumber = onboardingStepNumber(step)
  const headingRef = React.useRef<HTMLHeadingElement>(null)

  React.useEffect(() => {
    track("onboarding_step_viewed", { step, step_number: stepNumber })
  }, [step, stepNumber])

  const firstRender = React.useRef(true)
  React.useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    headingRef.current?.focus()
  }, [step])

  function go(next: OnboardingStep) {
    setError(null)
    setStep(next)
  }

  function finish(outcome: "completed" | "exited", connected: AgentClient | null = null) {
    track(outcome === "completed" ? "onboarding_completed" : "onboarding_exited", {
      step,
      source: source ?? "skipped",
      use_case: useCase ?? "skipped",
      agent_client: client,
      agent_setup_copied: copied,
      agent_connected: connected ?? "none",
      first_paste_saved: firstPaste !== null,
    })
    router.replace("/dashboard")
    router.refresh()
  }

  async function save<Outcome extends { ok: boolean; error?: string }>(
    action: () => Promise<Outcome>,
  ): Promise<Outcome | null> {
    setPending(true)
    setError(null)
    const result = await action().catch(() => null)
    setPending(false)
    if (!result?.ok) {
      setError(result?.error ?? t("saveFailed"))
      return null
    }
    return result
  }

  function trackStep(done: OnboardingStep, value?: string) {
    track(value ? "onboarding_step_completed" : "onboarding_step_skipped", {
      step: done,
      step_number: onboardingStepNumber(done),
      ...(value ? { value } : {}),
    })
  }

  async function answerSource(answer: SignupSource | "skipped") {
    if (sourceSaved.current) return go("use_case")
    if (!(await save(() => saveSignupSource(answer)))) return
    sourceSaved.current = true
    if (answer === "skipped") setSource(null)
    trackStep("source", answer === "skipped" ? undefined : answer)
    go("use_case")
  }

  async function saveOptIn() {
    if (!offerProductEmails || !productEmails || optedIn.current) return true
    if (!(await save(optInToProductEmails))) return false
    optedIn.current = true
    return true
  }

  async function answerUseCase(answer: UseCase | "skipped") {
    if (!(await saveOptIn())) return
    if (answer === "skipped") {
      if (!sourceSaved.current && !(await save(() => saveSignupSource("skipped")))) return
      sourceSaved.current = true
      setUseCase(null)
      trackStep("use_case")
    } else {
      const saved = await save(() => saveUseCase(answer))
      if (!saved) return
      sourceSaved.current = true
      if (saved.ok && saved.defaults) setDefaults(saved.defaults)
      trackStep("use_case", answer)
    }
    go("defaults")
  }

  async function answerDefaults(answer: PasteDefaults | "skipped") {
    if (answer === "skipped") {
      setDefaults(initialDefaults)
      trackStep("defaults")
      return go("first_paste")
    }
    if (!(await save(() => savePasteDefaults(answer.visibility, answer.expiry)))) return
    trackStep("defaults", `${answer.visibility}:${answer.expiry}`)
    go("first_paste")
  }

  function finishFirstPaste(saved: FirstPaste | null) {
    trackStep("first_paste", saved ? "saved" : undefined)
    go("agent")
  }

  async function exit() {
    if (step === "use_case" && !(await saveOptIn())) return
    if (!sourceSaved.current && !(await save(() => saveSignupSource("skipped")))) return
    sourceSaved.current = true
    finish("exited")
  }

  function onCopy(which: AgentClient) {
    setCopied(true)
    track("onboarding_agent_setup_copied", { client: which })
  }

  function completeAgentStep(connected: AgentClient | null) {
    trackStep("agent", connected ?? undefined)
    finish("completed", connected)
  }

  return (
    <div className="flex min-h-svh bg-background">
      <div className="flex min-w-0 flex-1 flex-col lg:w-3/5 lg:flex-none lg:px-10 lg:py-8">
        <header className="flex items-center justify-between gap-4 px-5 pt-[max(1.25rem,env(safe-area-inset-top))] lg:px-2 lg:pt-1.5">
          <Logo />
          {step === "agent" ? null : (
            <Button variant="ghost" size="sm" disabled={pending} onClick={exit}>
              {t("skipSetup")}
            </Button>
          )}
        </header>

        <main className="flex flex-1 justify-center px-5 pt-8 pb-28 lg:items-center lg:p-0">
          <div className="flex w-full min-w-0 flex-col gap-6 lg:max-w-[440px]">
            <StepProgress current={stepNumber} total={ONBOARDING_STEPS.length} />

            <div
              key={step}
              className="flex flex-col gap-6 animate-in fade-in slide-in-from-right-2 duration-200 motion-reduce:animate-none"
            >
              {step === "source" ? (
                <ChoiceStep
                  headingRef={headingRef}
                  title={t("source.title")}
                  subtitle={t("source.subtitle")}
                  name="source"
                  columns={2}
                  value={source}
                  disabled={sourceSaved.current || pending}
                  options={SIGNUP_SOURCES.map((value) => ({
                    value,
                    label: t(`source.options.${value}`),
                  }))}
                  onChange={setSource}
                  onSubmit={() => answerSource(source ?? "skipped")}
                  footer={
                    <StepActions
                      pending={pending}
                      canContinue={source !== null || sourceSaved.current}
                      onSkip={sourceSaved.current ? undefined : () => answerSource("skipped")}
                      continueLabel={t("continue")}
                      skipLabel={t("skip")}
                    />
                  }
                />
              ) : null}

              {step === "use_case" ? (
                <ChoiceStep
                  headingRef={headingRef}
                  title={t("useCase.title")}
                  subtitle={t("useCase.subtitle")}
                  name="use_case"
                  columns={1}
                  value={useCase}
                  disabled={pending}
                  options={USE_CASES.map((value) => ({
                    value,
                    label: t(`useCase.options.${value}`),
                    icon: USE_CASE_ICONS[value],
                  }))}
                  onChange={setUseCase}
                  onSubmit={() => useCase && answerUseCase(useCase)}
                  extra={
                    offerProductEmails ? (
                      <label
                        htmlFor="product-emails"
                        className="flex min-h-10 cursor-pointer items-center gap-2.5 text-sm"
                      >
                        <Checkbox
                          id="product-emails"
                          checked={productEmails}
                          disabled={pending}
                          onCheckedChange={(checked) => setProductEmails(checked === true)}
                        />
                        {t(
                          offerProductEmails === "updatesAndSurveys"
                            ? "productEmailsOptInSurveys"
                            : "productEmailsOptIn",
                        )}
                      </label>
                    ) : null
                  }
                  footer={
                    <StepActions
                      pending={pending}
                      canContinue={useCase !== null}
                      onBack={() => go("source")}
                      onSkip={() => answerUseCase("skipped")}
                      backLabel={t("back")}
                      continueLabel={t("continue")}
                      skipLabel={t("skip")}
                    />
                  }
                />
              ) : null}

              {step === "defaults" ? (
                <DefaultsStep
                  headingRef={headingRef}
                  value={defaults}
                  pending={pending}
                  onChange={setDefaults}
                  onBack={() => go("use_case")}
                  onSkip={() => answerDefaults("skipped")}
                  onSubmit={() => answerDefaults(defaults)}
                />
              ) : null}

              {step === "first_paste" ? (
                <FirstPasteStep
                  headingRef={headingRef}
                  defaults={defaults}
                  shareOrigin={shareOrigin}
                  saved={firstPaste}
                  onSaved={(paste) => {
                    setFirstPaste(paste)
                    track("onboarding_first_paste_saved", {
                      visibility: defaults.visibility,
                      expiry: defaults.expiry,
                    })
                  }}
                  onBack={() => go("defaults")}
                  onDone={finishFirstPaste}
                />
              ) : null}

              {step === "agent" ? (
                <AgentStep
                  origin={origin}
                  heading={
                    <StepHeading
                      headingRef={headingRef}
                      title={t("agent.title")}
                      subtitle={t("agent.subtitle")}
                    />
                  }
                  client={client}
                  onClientChange={(next) => {
                    setClient(next)
                    track("onboarding_agent_client_selected", { client: next })
                  }}
                  onSetupUsed={onCopy}
                  onBack={() => go("first_paste")}
                  onFinish={completeAgentStep}
                />
              ) : null}

              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
        </main>
      </div>

      <aside
        aria-hidden
        className="dark relative hidden w-2/5 overflow-hidden border-s border-border bg-sidebar lg:block"
      >
        <LifeField />
      </aside>
    </div>
  )
}

function StepProgress({ current, total }: { current: number; total: number }) {
  const t = useTranslations("Onboarding")
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] leading-[18px] text-muted-foreground tabular-nums">
        {t("progress", { current, total })}
      </p>
      <div className="flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={cn(
              "rounded-sm h-1 flex-1 bg-border transition-colors duration-300 motion-reduce:transition-none",
              i < current && "bg-primary",
            )}
          />
        ))}
      </div>
    </div>
  )
}

function ChoiceStep<Value extends string>({
  headingRef,
  title,
  subtitle,
  name,
  columns,
  value,
  disabled,
  options,
  onChange,
  onSubmit,
  extra,
  footer,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>
  title: string
  subtitle: string
  name: string
  columns: 1 | 2
  value: Value | null
  disabled: boolean
  options: { value: Value; label: string; icon?: React.ComponentType<{ className?: string }> }[]
  onChange: (value: Value) => void
  onSubmit: () => void
  extra?: React.ReactNode
  footer: React.ReactNode
}) {
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <StepHeading headingRef={headingRef} title={title} subtitle={subtitle} />
      <fieldset
        aria-labelledby="onboarding-title"
        className={cn("grid gap-2", columns === 2 && "sm:grid-cols-2")}
      >
        {options.map((option) => {
          const Icon = option.icon
          return (
            <label key={option.value} className={choiceCardClass}>
              {Icon ? <Icon className="size-4 shrink-0 text-muted-foreground" /> : null}
              <span className="min-w-0 flex-1">{option.label}</span>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                disabled={disabled && value !== option.value}
                onChange={() => onChange(option.value)}
                className="peer sr-only"
              />
              <RadioMark />
            </label>
          )
        })}
      </fieldset>
      {extra}
      {footer}
    </form>
  )
}

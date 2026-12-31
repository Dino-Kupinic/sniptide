"use client"

import { Button } from "@sniptide/ui/components/button"
import { Popover, PopoverContent, PopoverTitle } from "@sniptide/ui/components/popover"
import { useTranslations } from "next-intl"
import { usePathname, useRouter } from "next/navigation"
import * as React from "react"

import { track } from "@/lib/analytics"
import { markTourSeen } from "@/lib/onboarding-actions"
import {
  type ResolvedTourStep,
  resolveTourSteps,
  TOUR_PATH,
  tourScrollTop,
  type TourSide,
  type TourTrigger,
} from "@/lib/tour"

const START_DELAY_MS = 500
const TOUR_COLLISION_PADDING = { top: 64, right: 12, bottom: 16, left: 12 } as const

const TourContext = React.createContext<{ start: () => void } | null>(null)

export function useTour() {
  const tour = React.useContext(TourContext)
  if (!tour) throw new Error("useTour must be used inside TourProvider")
  return tour
}

function findTarget(name: string) {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
    if (element.getClientRects().length > 0) return element
  }
  return null
}

function scrollBehavior(): ScrollBehavior {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
}

function scrollTargetIntoView(element: HTMLElement, side: TourSide) {
  const behavior = scrollBehavior()
  let node: HTMLElement | null = element.parentElement
  let inPinnedChrome = false
  let scrollContainer: HTMLElement | null = null

  while (node && node !== document.documentElement) {
    const style = window.getComputedStyle(node)
    if (
      !scrollContainer &&
      (style.overflowY === "auto" || style.overflowY === "scroll") &&
      node.scrollHeight > node.clientHeight
    ) {
      scrollContainer = node
    }
    if (style.position === "fixed" || style.position === "sticky") {
      inPinnedChrome = true
    }
    node = node.parentElement
  }

  if (scrollContainer) {
    const containerRect = scrollContainer.getBoundingClientRect()
    const targetRect = element.getBoundingClientRect()
    const pad = 8
    if (targetRect.top < containerRect.top + pad) {
      scrollContainer.scrollBy({ top: targetRect.top - containerRect.top - pad, behavior })
    } else if (targetRect.bottom > containerRect.bottom - pad) {
      scrollContainer.scrollBy({ top: targetRect.bottom - containerRect.bottom + pad, behavior })
    }
  }

  if (inPinnedChrome) return

  const rect = element.getBoundingClientRect()
  const nextScrollY = tourScrollTop({
    scrollY: window.scrollY,
    viewportHeight: window.innerHeight,
    targetTop: rect.top,
    targetHeight: rect.height,
    side,
  })
  if (nextScrollY !== null && Math.abs(nextScrollY - window.scrollY) > 2) {
    window.scrollTo({ top: nextScrollY, behavior })
  }
}

interface Run {
  trigger: TourTrigger
  steps: ResolvedTourStep[]
  index: number
}

interface ActiveView {
  step: ResolvedTourStep
  number: number
  total: number
  anchor: HTMLElement
}

export function TourProvider({
  autoStart,
  onBeforeStart,
  children,
}: {
  autoStart: boolean

  onBeforeStart: () => void
  children: React.ReactNode
}) {
  const t = useTranslations("Tour")
  const pathname = usePathname()
  const router = useRouter()
  const autoStarted = React.useRef(autoStart)
  const [pending, setPending] = React.useState<TourTrigger | null>(autoStart ? "auto" : null)
  const [run, setRunState] = React.useState<Run | null>(null)

  const runRef = React.useRef<Run | null>(null)
  const setRun = React.useCallback((next: Run | null) => {
    runRef.current = next
    setRunState(next)
  }, [])
  const [active, setActive] = React.useState<ActiveView | null>(null)
  const nextRef = React.useRef<HTMLButtonElement>(null)
  const beforeStart = React.useRef(onBeforeStart)
  beforeStart.current = onBeforeStart

  const onDashboard = pathname === TOUR_PATH
  const step = run ? (run.steps[run.index] ?? null) : null

  const lastView = React.useRef<ActiveView | null>(null)
  if (active) lastView.current = active

  React.useEffect(() => {
    if (!autoStart || autoStarted.current) return
    autoStarted.current = true
    setPending("auto")
  }, [autoStart])

  React.useEffect(() => {
    if (!pending || !onDashboard) return
    beforeStart.current()
    const timer = setTimeout(() => {
      const steps = resolveTourSteps((name) => findTarget(name) !== null)
      setPending(null)
      if (steps.length === 0) return

      if (pending === "auto") void markTourSeen().catch(() => undefined)
      track("tour_started", { trigger: pending, steps: steps.length })
      setRun({ trigger: pending, steps, index: 0 })
    }, START_DELAY_MS)
    return () => clearTimeout(timer)
  }, [pending, onDashboard, setRun])

  const finish = React.useCallback(
    (outcome: "completed" | "skipped", reason?: "dismissed" | "navigated" | "target_gone") => {
      const current = runRef.current
      const last = current?.steps[current.index]
      if (!current || !last) return
      track(outcome === "completed" ? "tour_completed" : "tour_skipped", {
        trigger: current.trigger,
        step: last.id,
        step_number: current.index + 1,
        steps: current.steps.length,
        ...(reason ? { reason } : {}),
      })
      setRun(null)
    },
    [setRun],
  )

  React.useEffect(() => {
    if (!onDashboard) finish("skipped", "navigated")
  }, [onDashboard, finish])

  React.useEffect(() => {
    const current = runRef.current
    if (!step || !current) {
      setActive(null)
      return
    }
    const element = findTarget(step.target.name)
    if (!element) {
      finish("skipped", "target_gone")
      return
    }
    element.setAttribute("data-tour-current", "")
    scrollTargetIntoView(element, step.target.side)
    setActive({
      step,
      number: current.index + 1,
      total: current.steps.length,
      anchor: element,
    })
    track("tour_step_viewed", {
      trigger: current.trigger,
      step: step.id,
      step_number: current.index + 1,
    })

    const observer = new ResizeObserver(() => {
      if (element.getClientRects().length === 0) finish("skipped", "target_gone")
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      element.removeAttribute("data-tour-current")
    }
  }, [step, finish])

  const start = React.useCallback(() => {
    finish("skipped", "dismissed")
    setPending("menu")
    if (!onDashboard) router.push(TOUR_PATH)
  }, [onDashboard, router, finish])

  const context = React.useMemo(() => ({ start }), [start])
  const view = active ?? lastView.current
  const last = view ? view.number === view.total : false

  return (
    <TourContext.Provider value={context}>
      {children}
      <Popover
        open={active !== null}
        onOpenChange={(open, details) => {
          if (!open && details.reason === "escape-key") finish("skipped", "dismissed")
        }}
      >
        {view ? (
          <PopoverContent
            anchor={view.anchor}
            side={view.step.target.side}
            align="start"
            sideOffset={10}
            collisionPadding={TOUR_COLLISION_PADDING}
            sticky
            initialFocus={nextRef}
            data-tour-step={view.step.id}
            className="flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-3 p-4"
          >
            <div aria-live="polite" className="flex flex-col gap-1">
              <PopoverTitle className="text-sm leading-5 font-medium">
                {t(`steps.${view.step.id}.title`)}
              </PopoverTitle>
              <p className="text-sm leading-5 text-muted-foreground">
                {t(`steps.${view.step.id}.${view.step.target.body ?? "body"}`)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[13px] leading-[18px] text-muted-foreground tabular-nums">
                {t("progress", { current: view.number, total: view.total })}
              </span>
              <div className="ms-auto flex items-center gap-2">
                {last ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="max-lg:h-10"
                    onClick={() => finish("skipped", "dismissed")}
                  >
                    {t("skip")}
                  </Button>
                )}
                <Button
                  ref={nextRef}
                  size="sm"
                  className="max-lg:h-[38px]"
                  onClick={() => {
                    const current = runRef.current
                    if (last) finish("completed")
                    else if (current) setRun({ ...current, index: current.index + 1 })
                  }}
                >
                  {last ? t("done") : t("next")}
                </Button>
              </div>
            </div>
          </PopoverContent>
        ) : null}
      </Popover>
    </TourContext.Provider>
  )
}

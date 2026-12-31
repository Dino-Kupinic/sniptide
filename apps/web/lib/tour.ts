export type TourSide = "top" | "right" | "bottom"

export type TourBody = "bodyLibrary" | "bodyTab" | "bodyMobile"

interface TourTarget {
  name: string

  side: TourSide

  body?: TourBody
}

const TOUR_STEP_IDS = [
  "new_paste",
  "templates",
  "pastes",
  "collections",
  "search",
  "secrets",
  "more",
  "customize",
  "agent",
  "account",
] as const

export interface TourStep {
  id: (typeof TOUR_STEP_IDS)[number]
  targets: readonly TourTarget[]
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "new_paste",
    targets: [
      { name: "new-paste", side: "right" },
      { name: "new-paste-mobile", side: "bottom" },
    ],
  },
  { id: "templates", targets: [{ name: "templates", side: "top" }] },
  {
    id: "pastes",
    targets: [
      { name: "pastes", side: "right" },
      { name: "pastes-tab", side: "top", body: "bodyTab" },
    ],
  },
  {
    id: "collections",
    targets: [
      { name: "collections", side: "right" },
      { name: "library-tab", side: "top", body: "bodyLibrary" },
    ],
  },
  {
    id: "search",
    targets: [
      { name: "search", side: "right" },
      { name: "search-tab", side: "top" },
    ],
  },
  { id: "secrets", targets: [{ name: "secrets", side: "right" }] },
  { id: "more", targets: [{ name: "more", side: "right" }] },
  {
    id: "customize",
    targets: [
      { name: "customize", side: "bottom" },
      { name: "customize-mobile", side: "bottom" },
    ],
  },
  { id: "agent", targets: [{ name: "agent", side: "bottom" }] },
  {
    id: "account",
    targets: [
      { name: "account", side: "right" },
      { name: "account-mobile", side: "bottom", body: "bodyMobile" },
    ],
  },
]

export interface ResolvedTourStep {
  id: TourStep["id"]
  target: TourTarget
}

export function resolveTourSteps(
  isOnScreen: (name: string) => boolean,
  steps: readonly TourStep[] = TOUR_STEPS,
): ResolvedTourStep[] {
  return steps.flatMap((step) => {
    const target = step.targets.find((candidate) => isOnScreen(candidate.name))
    return target ? [{ id: step.id, target }] : []
  })
}

export const TOUR_PATH = "/dashboard"

export type TourTrigger = "auto" | "menu"

export interface TourScrollInput {
  scrollY: number
  viewportHeight: number
  targetTop: number
  targetHeight: number
  side: TourSide
}

const TOP_BAR_CLEARANCE = 64
const BOTTOM_CLEARANCE = 24
const POPOVER_CLEARANCE = 200

export function tourScrollTop({
  scrollY,
  viewportHeight,
  targetTop,
  targetHeight,
  side,
}: TourScrollInput): number | null {
  const absTop = scrollY + targetTop
  const targetBottom = targetTop + targetHeight

  if (side === "top") {
    const desiredTop = Math.min(
      TOP_BAR_CLEARANCE + POPOVER_CLEARANCE,
      Math.round(viewportHeight * 0.36),
    )
    const minVisibleTarget = Math.min(
      targetHeight,
      Math.max(120, viewportHeight - desiredTop - BOTTOM_CLEARANCE),
    )
    if (
      targetTop >= desiredTop &&
      targetTop + minVisibleTarget <= viewportHeight - BOTTOM_CLEARANCE
    ) {
      return null
    }
    return Math.max(0, Math.round(absTop - desiredTop))
  }

  if (side === "bottom") {
    if (
      targetTop >= TOP_BAR_CLEARANCE &&
      targetBottom + POPOVER_CLEARANCE <= viewportHeight - BOTTOM_CLEARANCE
    ) {
      return null
    }
    const available = viewportHeight - TOP_BAR_CLEARANCE - BOTTOM_CLEARANCE
    if (targetHeight + POPOVER_CLEARANCE <= available) {
      const extra = Math.round((available - targetHeight - POPOVER_CLEARANCE) / 3)
      return Math.max(0, Math.round(absTop - TOP_BAR_CLEARANCE - extra))
    }
    return Math.max(0, Math.round(absTop - TOP_BAR_CLEARANCE - 12))
  }

  if (targetTop >= TOP_BAR_CLEARANCE && targetBottom <= viewportHeight - BOTTOM_CLEARANCE) {
    return null
  }
  return Math.max(0, Math.round(absTop - Math.round(viewportHeight * 0.25)))
}

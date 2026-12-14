type TourSide = "top" | "right" | "bottom"

interface TourTarget {
  name: string

  side: TourSide

  body?: "bodyLibrary"
}

export interface TourStep {
  id: "new_paste" | "templates" | "collections" | "search" | "agent"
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
    id: "search",
    targets: [
      { name: "search", side: "right" },
      { name: "search-tab", side: "top" },
    ],
  },
  {
    id: "collections",
    targets: [
      { name: "collections", side: "right" },
      { name: "library-tab", side: "top", body: "bodyLibrary" },
    ],
  },
  { id: "agent", targets: [{ name: "agent", side: "bottom" }] },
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

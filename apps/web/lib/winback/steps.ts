import type { WinbackMessage } from "@/lib/email/content"
import { DAY } from "@/lib/time"

export const WINBACK_STEPS = ["views", "question", "dormant"] as const
export type WinbackStep = (typeof WINBACK_STEPS)[number]

const QUIET_AFTER = DAY
export const DORMANT_AFTER = 30 * DAY
const EXPIRING_WITHIN = 7 * DAY

export const EARLY_UNTIL = 14 * DAY

export interface WinbackCandidate {
  createdAt: number

  lastActiveAt: number
  sent: readonly string[]

  views: number
  livePastes: number
  nextExpiry: number | null
}

export function nextWinbackStep(
  candidate: WinbackCandidate,
  now: number,
  options: { replies: boolean },
): WinbackStep | null {
  const age = now - candidate.createdAt
  const quiet = candidate.lastActiveAt < candidate.createdAt + QUIET_AFTER
  const due = (step: WinbackStep) => !candidate.sent.includes(step)
  if (due("dormant") && now - candidate.lastActiveAt >= DORMANT_AFTER) return "dormant"
  if (!quiet) return null
  if (due("views") && age >= 2 * DAY && age < 7 * DAY && candidate.views > 0) return "views"
  if (due("question") && options.replies && age >= 7 * DAY && age < EARLY_UNTIL) return "question"
  return null
}

export function winbackMessage(
  step: WinbackStep,
  candidate: WinbackCandidate,
  now: number,
): WinbackMessage {
  if (step === "views") return { step, pastes: candidate.livePastes, views: candidate.views }
  if (step === "question") return { step }
  if (candidate.nextExpiry !== null && candidate.nextExpiry - now <= EXPIRING_WITHIN)
    return { step, variant: "expiring", expiresAt: new Date(candidate.nextExpiry) }
  if (candidate.livePastes > 0)
    return { step, variant: "default", pastes: candidate.livePastes, views: candidate.views }
  return { step, variant: "empty" }
}

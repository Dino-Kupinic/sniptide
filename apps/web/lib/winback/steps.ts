import type { WinbackMessage } from "@/lib/email/content"
import { DAY } from "@/lib/time"

// The win-back sequence for accounts that stop using Sniptide after their first day:
//
// - "views", days 2 to 6: other people opened the account's pastes. Skipped without views.
// - "question", days 7 to 13: asks what the person wanted to share. Only when replies reach
//   someone (WINBACK_REPLY_TO).
// - "dormant", after 30 days without activity: the account's live pastes, one that expires within
//   a week, or that they expired. Sent once per account, and the last email of the sequence.
//
// Any activity after the first day ends the first two steps, and each step goes out at most once.
export const WINBACK_STEPS = ["views", "question", "dormant"] as const
export type WinbackStep = (typeof WINBACK_STEPS)[number]

const QUIET_AFTER = DAY
export const DORMANT_AFTER = 30 * DAY
const EXPIRING_WITHIN = 7 * DAY
// Accounts younger than this can still get the first two steps.
export const EARLY_UNTIL = 14 * DAY

export interface WinbackCandidate {
  createdAt: number
  // The latest of the sign-up, a session, a paste and recorded account activity, in milliseconds.
  lastActiveAt: number
  sent: readonly string[]
  // Views on pastes that are still online.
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

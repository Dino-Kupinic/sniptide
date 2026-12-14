import { describe, expect, test } from "bun:test"

import { nextWinbackStep, type WinbackCandidate, winbackMessage } from "@/lib/winback/steps"

const DAY = 86_400_000
const signedUp = Date.UTC(2026, 11, 1)
const quiet: WinbackCandidate = {
  createdAt: signedUp,
  lastActiveAt: signedUp + DAY / 2,
  sent: [],
  views: 3,
  livePastes: 1,
  nextExpiry: null,
}
const at = (days: number) => signedUp + days * DAY

describe("win-back steps", () => {
  test("a quiet account gets views, then the question, then the dormant email", () => {
    const replies = { replies: true }
    expect(nextWinbackStep(quiet, at(1), replies)).toBeNull()
    expect(nextWinbackStep(quiet, at(2), replies)).toBe("views")
    expect(nextWinbackStep({ ...quiet, sent: ["views"] }, at(3), replies)).toBeNull()
    expect(nextWinbackStep({ ...quiet, sent: ["views"] }, at(7), replies)).toBe("question")
    expect(nextWinbackStep({ ...quiet, sent: ["views", "question"] }, at(20), replies)).toBeNull()
    expect(nextWinbackStep({ ...quiet, sent: ["views", "question"] }, at(31), replies)).toBe(
      "dormant",
    )
    expect(nextWinbackStep({ ...quiet, sent: ["dormant"] }, at(400), replies)).toBeNull()
  })
  test("no views, no reply address or a return skips the early steps", () => {
    expect(nextWinbackStep({ ...quiet, views: 0 }, at(3), { replies: true })).toBeNull()
    expect(nextWinbackStep(quiet, at(8), { replies: false })).toBeNull()
    const returned = { ...quiet, lastActiveAt: at(2) }
    expect(nextWinbackStep(returned, at(3), { replies: true })).toBeNull()
    expect(nextWinbackStep(returned, at(8), { replies: true })).toBeNull()
    expect(nextWinbackStep(returned, at(32), { replies: true })).toBe("dormant")
  })
  test("an account that missed the early steps gets only the dormant email", () => {
    expect(nextWinbackStep(quiet, at(15), { replies: true })).toBeNull()
    expect(nextWinbackStep(quiet, at(300), { replies: true })).toBe("dormant")
  })
  test("the dormant email leads with an expiry within a week, then live pastes", () => {
    const now = at(40)
    expect(winbackMessage("dormant", { ...quiet, nextExpiry: now + 3 * DAY }, now)).toEqual({
      step: "dormant",
      variant: "expiring",
      expiresAt: new Date(now + 3 * DAY),
    })
    expect(winbackMessage("dormant", { ...quiet, nextExpiry: now + 8 * DAY }, now)).toEqual({
      step: "dormant",
      variant: "default",
      pastes: 1,
      views: 3,
    })
    expect(winbackMessage("dormant", { ...quiet, livePastes: 0 }, now)).toEqual({
      step: "dormant",
      variant: "empty",
    })
  })
})

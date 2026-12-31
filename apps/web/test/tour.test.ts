import { describe, expect, test } from "bun:test"

import { resolveTourSteps, TOUR_STEPS, tourScrollTop } from "@/lib/tour"
import de from "@/messages/de/onboarding.json"
import en from "@/messages/en/onboarding.json"
import es from "@/messages/es/onboarding.json"
import ja from "@/messages/ja/onboarding.json"
import zh from "@/messages/zh/onboarding.json"

describe("tour steps", () => {
  test("the tour covers the main parts of the app and stays under ten stops", () => {
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(3)
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(10)
  })

  test("desktop points at the sidebar and the dashboard", () => {
    const desktop = new Set([
      "new-paste",
      "templates",
      "pastes",
      "collections",
      "search",
      "secrets",
      "more",
      "customize",
      "agent",
      "account",
    ])
    expect(resolveTourSteps((name) => desktop.has(name))).toEqual([
      { id: "new_paste", target: { name: "new-paste", side: "right" } },
      { id: "templates", target: { name: "templates", side: "top" } },
      { id: "pastes", target: { name: "pastes", side: "right" } },
      { id: "collections", target: { name: "collections", side: "right" } },
      { id: "search", target: { name: "search", side: "right" } },
      { id: "secrets", target: { name: "secrets", side: "right" } },
      { id: "more", target: { name: "more", side: "right" } },
      { id: "customize", target: { name: "customize", side: "bottom" } },
      { id: "agent", target: { name: "agent", side: "bottom" } },
      { id: "account", target: { name: "account", side: "right" } },
    ])
  })

  test("a phone points at the tab bar and the top bar, with its own text where it differs", () => {
    const phone = new Set([
      "new-paste-mobile",
      "templates",
      "pastes-tab",
      "library-tab",
      "search-tab",
      "customize-mobile",
      "agent",
      "account-mobile",
    ])
    expect(resolveTourSteps((name) => phone.has(name))).toEqual([
      { id: "new_paste", target: { name: "new-paste-mobile", side: "bottom" } },
      { id: "templates", target: { name: "templates", side: "top" } },
      { id: "pastes", target: { name: "pastes-tab", side: "top", body: "bodyTab" } },
      { id: "collections", target: { name: "library-tab", side: "top", body: "bodyLibrary" } },
      { id: "search", target: { name: "search-tab", side: "top" } },
      { id: "customize", target: { name: "customize-mobile", side: "bottom" } },
      { id: "agent", target: { name: "agent", side: "bottom" } },
      { id: "account", target: { name: "account-mobile", side: "bottom", body: "bodyMobile" } },
    ])
  })

  test("a step without a target on screen is left out", () => {
    const withoutAgentWidget = new Set(["new-paste", "search", "collections", "account"])
    expect(resolveTourSteps((name) => withoutAgentWidget.has(name)).map((step) => step.id)).toEqual(
      ["new_paste", "collections", "search", "account"],
    )
    expect(resolveTourSteps(() => false)).toEqual([])
  })

  test("every step and every text a target asks for has a message in each language", () => {
    for (const catalog of [en, de, es, ja, zh]) {
      const steps: Record<string, Record<string, string>> = catalog.Tour.steps
      for (const step of TOUR_STEPS) {
        expect(steps[step.id]?.title).toBeTruthy()
        expect(steps[step.id]?.body).toBeTruthy()
        for (const target of step.targets) {
          if (target.body) expect(steps[step.id]?.[target.body]).toBeTruthy()
        }
      }
    }
  })

  test("scrolling a tall top-anchored widget leaves room for the popover below the top bar", () => {
    const nextScrollY = tourScrollTop({
      scrollY: 0,
      viewportHeight: 900,
      targetTop: 477,
      targetHeight: 874,
      side: "top",
    })
    expect(nextScrollY).toBe(213)
    const resultingTop = 477 - (nextScrollY ?? 0)
    expect(resultingTop).toBeGreaterThanOrEqual(240)
  })

  test("scrolling a bottom-anchored widget skips scrolling when both target and popover fit", () => {
    expect(
      tourScrollTop({
        scrollY: 0,
        viewportHeight: 900,
        targetTop: 157,
        targetHeight: 296,
        side: "bottom",
      }),
    ).toBeNull()
  })

  test("scrolling a bottom-anchored header button above the viewport brings it back into view", () => {
    expect(
      tourScrollTop({
        scrollY: 213,
        viewportHeight: 900,
        targetTop: -114,
        targetHeight: 34,
        side: "bottom",
      }),
    ).toBe(0)
  })
})

import { createDb } from "@workspace/db"
import { onboarding, user } from "@workspace/db/schema"
import { eq } from "drizzle-orm"
import { expect } from "e2e"

import { databaseUrl } from "./environment"
import { test } from "./fixtures"

async function tourSeen(email: string, seen: boolean | "read") {
  const db = createDb(databaseUrl())
  try {
    const [account] = await db.select({ id: user.id }).from(user).where(eq(user.email, email))
    if (!account) throw new Error(`No test account for ${email}.`)
    if (seen !== "read") {
      await db
        .update(onboarding)
        .set({ tourSeenAt: seen ? new Date() : null })
        .where(eq(onboarding.userId, account.id))
    }
    const [row] = await db
      .select({ tourSeenAt: onboarding.tourSeenAt })
      .from(onboarding)
      .where(eq(onboarding.userId, account.id))
    return row?.tourSeenAt ?? null
  } finally {
    await db.$client.end()
  }
}

test("a new account gets the tour once and can walk through it", async ({
  account,
  app,
  browser,
  screen,
}) => {
  await tourSeen(account.email, false)
  await app.open("/dashboard")

  const tour = screen.getByRole("dialog")
  await expect(tour.getByRole("heading", "Save a paste")).toBeVisible()
  await expect(tour.getByText("1 of 9")).toBeVisible()
  await expect(tour.getByRole("button", "Next")).toBeFocused()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", "new-paste")
  await app.screenshot("tour-first-step")

  const stops = [
    ["Find your pastes", "pastes"],
    ["Group pastes in collections", "collections"],
    ["Find anything", "search"],
    ["Keep secrets encrypted", "secrets"],
    ["Shared pastes and Trash", "more"],
    ["Arrange your dashboard", "customize"],
    ["Connect your agent", "agent"],
    ["Settings and help", "account"],
  ] as const
  for (const [title, target] of stops) {
    await tour.getByRole("button", "Next").tap()
    await expect(tour.getByRole("heading", title)).toBeVisible()
    await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", target)
  }
  await expect(tour.getByText("9 of 9")).toBeVisible()
  await expect(tour.getByRole("button", "Skip tour")).toHaveCount(0)
  await tour.getByRole("button", "Done").tap()
  await expect(screen.getByRole("dialog")).toHaveCount(0)
  await expect(browser.locator("[data-tour-current]")).toHaveCount(0)

  expect(await tourSeen(account.email, "read")).not.toBeNull()
  await app.open("/dashboard")
  await expect(screen.getByRole("heading", "Connect an agent")).toBeVisible()
  await expect(screen.getByRole("dialog")).toHaveCount(0)
})

test("Escape and Skip end the tour, and the account menu starts it again", async ({
  account,
  app,
  browser,
  screen,
}) => {
  await tourSeen(account.email, false)
  await app.open("/dashboard")
  await expect(screen.getByRole("heading", "Save a paste")).toBeVisible()
  await browser.keyboard.press("Escape")
  await expect(screen.getByRole("dialog")).toHaveCount(0)

  await app.open("/settings")
  await screen.getByRole("button", new RegExp(account.email.split("@")[0] ?? "")).tap()
  await screen.getByRole("menuitem", "Take the tour").tap()
  await expect(browser).toHaveURL(/\/dashboard$/)
  await expect(screen.getByRole("heading", "Save a paste")).toBeVisible()
  await screen.getByRole("dialog").getByRole("button", "Skip tour").tap()
  await expect(screen.getByRole("dialog")).toHaveCount(0)
})

test("leaving the dashboard ends the tour, and a removed widget drops its step", async ({
  account,
  app,
  browser,
  screen,
}) => {
  await app.open("/dashboard")
  await screen.getByRole("button", "Remove Agents from the dashboard").tap()
  await expect(screen.getByRole("heading", "Connect an agent")).toHaveCount(0)

  await tourSeen(account.email, false)
  await app.open("/dashboard")
  const tour = screen.getByRole("dialog")
  await expect(tour.getByText("1 of 8")).toBeVisible()

  await browser.setViewport({ width: 390, height: 844 })
  await expect(screen.getByRole("dialog")).toHaveCount(0)
  await browser.setViewport({ width: 1280, height: 900 })
  await screen.getByRole("button", new RegExp(account.email.split("@")[0] ?? "")).tap()
  await screen.getByRole("menuitem", "Take the tour").tap()
  await expect(tour.getByText("1 of 8")).toBeVisible()

  await screen.getByRole("link", "Analytics", { visible: true }).first().tap()
  await expect(browser).toHaveURL(/\/analytics$/)
  await expect(screen.getByRole("dialog")).toHaveCount(0)
})

test("on a phone the tour points at the tab bar and the top bar", async ({
  account,
  app,
  browser,
  screen,
}) => {
  await browser.setViewport({ width: 390, height: 844 })
  await tourSeen(account.email, false)
  await app.open("/dashboard")

  const tour = screen.getByRole("dialog")
  await expect(tour.getByRole("heading", "Save a paste")).toBeVisible()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute(
    "data-tour",
    "new-paste-mobile",
  )
  await expect(tour.getByText("1 of 7")).toBeVisible()
  await tour.getByRole("button", "Next").tap()
  await expect(tour.getByText(/^Pastes lists everything you saved/)).toBeVisible()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", "pastes-tab")
  await tour.getByRole("button", "Next").tap()
  await expect(tour.getByText(/^Collections are in Library\./)).toBeVisible()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", "library-tab")
  await app.screenshot("tour-phone-library")
  await tour.getByRole("button", "Next").tap()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", "search-tab")
  await tour.getByRole("button", "Next").tap()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute(
    "data-tour",
    "customize-mobile",
  )
  await tour.getByRole("button", "Next").tap()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute("data-tour", "agent")
  await tour.getByRole("button", "Next").tap()
  await expect(tour.getByText(/^Your account menu has Settings/)).toBeVisible()
  await expect(browser.locator("[data-tour-current]")).toHaveAttribute(
    "data-tour",
    "account-mobile",
  )
  await expect(tour.getByRole("button", "Done")).toBeVisible()
  expect(await browser.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  )
})

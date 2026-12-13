import { randomUUID } from "node:crypto"

import type { Browser } from "@e2e-dev/web"
import { expect } from "e2e"

import { test } from "./fixtures"

// Heights of the first two visible code rows and whether the code scrolls sideways, read from
// the rendered layout so the check holds whatever classes produce it.
function codeLayout(browser: Browser) {
  return browser.evaluate(() => {
    const rows = [...document.querySelectorAll("[data-slot=code-row]")].filter((row) =>
      row.checkVisibility(),
    )
    const [first, second] = rows.map((row) => row.getBoundingClientRect().height)
    const list = rows[0]?.closest("[data-slot=code-list]")?.parentElement
    return {
      longRowLines: Math.round((first ?? 0) / (second ?? 1)),
      scrolls: list ? list.scrollWidth > list.clientWidth : false,
    }
  })
}

test("long lines stay on one scrolling row until Wrap lines is on", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/new")
  await screen.getByLabel("Title").fill(`Long line ${randomUUID()}`)
  await screen.getByLabel("Contents of untitled.txt").fill(`${"word ".repeat(120)}\nshort`)
  await screen.getByRole("button", /^Create paste/).tap()
  await expect(browser).toHaveURL(/\/pastes\/[^/]+$/)

  await expect.poll(() => codeLayout(browser)).toEqual({ longRowLines: 1, scrolls: true })

  const wrap = screen.getByRole("button", "Wrap lines", { visible: true })
  await wrap.tap()
  await expect(wrap).toHaveAttribute("aria-pressed", "true")
  await expect.poll(async () => (await codeLayout(browser)).longRowLines).toBeGreaterThan(1)
  expect((await codeLayout(browser)).scrolls).toBe(false)
})

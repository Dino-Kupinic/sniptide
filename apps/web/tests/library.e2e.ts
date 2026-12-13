import { randomUUID } from "node:crypto"

import type { App, Screen } from "e2e"
import { expect } from "e2e"

import { test } from "./fixtures"

// The server rules for trash, collections and bulk actions have database tests. These tests
// check that the screens reach them: selection, the selection bar, the Undo toast, the trash
// list, the collection dialog and the phone Library.

async function createPaste(app: App, screen: Screen, title: string) {
  await app.open("/new")
  await screen.getByLabel("Title").fill(title)
  await screen.getByLabel("Contents of untitled.txt").fill(`${title} body`)
  await screen.getByRole("button", /^Create paste/).tap()
  await expect(screen.getByRole("heading", title)).toBeVisible()
}

// The sidebar lists pastes too, so a table row is found by its selection checkbox.
function row(screen: Screen, title: string) {
  return screen.getByRole("checkbox", `Select “${title}”`)
}

test("selected pastes move to trash, Undo brings them back and Trash restores one", async ({
  app,
  screen,
}) => {
  const tag = randomUUID().slice(0, 8)
  const alpha = `Alpha ${tag}`
  const beta = `Beta ${tag}`
  await createPaste(app, screen, alpha)
  await createPaste(app, screen, beta)

  await app.open("/pastes")
  await screen.getByRole("checkbox", "Select all on this page").tap()
  await expect(screen.getByRole("checkbox", `Select “${alpha}”`)).toBeChecked()
  await expect(screen.getByRole("checkbox", `Select “${beta}”`)).toBeChecked()
  await screen.getByRole("button", "Move to trash").tap()
  await expect(row(screen, alpha)).not.toBeVisible()
  await expect(row(screen, beta)).not.toBeVisible()
  await screen.getByRole("button", "Undo").tap()
  await expect(row(screen, alpha)).toBeVisible()
  await expect(row(screen, beta)).toBeVisible()

  await screen.getByRole("checkbox", `Select “${alpha}”`).tap()
  await expect(screen.getByRole("checkbox", "Select all on this page")).toHaveAttribute(
    "aria-checked",
    "mixed",
  )
  await screen.getByRole("button", "Move to trash").tap()
  await expect(row(screen, alpha)).not.toBeVisible()
  await expect(row(screen, beta)).toBeVisible()

  await app.open("/trash")
  await expect(screen.getByRole("checkbox", `Select “${alpha}”`)).toBeVisible()
  await expect(screen.getByRole("checkbox", `Select “${beta}”`)).not.toBeVisible()
  await screen.getByRole("button", "Restore").tap()
  await expect(screen.getByRole("checkbox", `Select “${alpha}”`)).not.toBeVisible()

  await app.open("/pastes")
  await expect(row(screen, alpha)).toBeVisible()
})

test("a new collection holds the pastes moved into it", async ({ app, browser, screen }) => {
  const tag = randomUUID().slice(0, 8)
  const kept = `Kept ${tag}`
  const other = `Other ${tag}`
  const collection = `Box ${tag}`
  await createPaste(app, screen, kept)
  await createPaste(app, screen, other)

  await app.open("/collections")
  await screen.getByRole("button", "Create your first collection").tap()
  await screen.getByLabel("Name").fill(collection)
  await screen.getByRole("button", "Create collection").tap()
  await expect(screen.getByRole("dialog")).not.toBeVisible()

  await app.open("/pastes")
  await screen.getByRole("checkbox", `Select “${kept}”`).tap()
  await screen.getByRole("button", "Move to collection").tap()
  await screen.getByRole("menuitem", collection).tap()

  await app.open("/collections")
  await screen.getByRole("link", new RegExp(collection), { visible: true }).first().tap()
  await expect(browser).toHaveURL(/\/collections\/[^/]+$/)
  await expect(screen.getByRole("heading", collection)).toBeVisible()
  await expect(row(screen, kept)).toBeVisible()
  await expect(row(screen, other)).not.toBeVisible()

  await browser.setViewport({ width: 390, height: 844 })
  await app.open("/library")
  await expect(screen.getByRole("link", new RegExp(collection), { visible: true })).toBeVisible()
})

test("paste defaults from Settings reach the editor and the phone Settings screen", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/settings?tab=defaults")
  await screen.getByRole("radio", "Public", { visible: true }).check()
  await expect(screen.getByRole("radio", "Public", { visible: true })).toBeChecked()
  await expect(screen.getByRole("status").filter({ hasText: "Saved" })).toBeVisible()

  await app.open("/new")
  await expect(screen.getByRole("radio", "Public", { visible: true })).toBeChecked()

  await browser.setViewport({ width: 390, height: 844 })
  await app.open("/settings")
  const visibility = screen.getByRole("link", /^Visibility/, { visible: true })
  await expect(visibility).toContainText("Public")
  await visibility.tap()
  await expect(screen.getByRole("radio", "Public", { visible: true })).toBeChecked()
})

test("on a phone the tab bar reaches Library, Trash and a paste", async ({
  app,
  browser,
  screen,
}) => {
  const title = `Phone ${randomUUID().slice(0, 8)}`
  await createPaste(app, screen, title)
  await browser.setViewport({ width: 390, height: 844 })

  await app.open("/dashboard")
  await screen.getByRole("link", "Library", { visible: true }).tap()
  await expect(screen.getByRole("heading", "Library")).toBeVisible()
  await screen.getByRole("link", "Trash", { visible: true }).tap()
  await expect(screen.getByRole("heading", "Trash")).toBeVisible()

  await screen.getByRole("link", "Pastes", { visible: true }).tap()
  await expect(screen.getByRole("heading", "My pastes")).toBeVisible()
  await screen.getByRole("link", title, { visible: true }).tap()
  await expect(screen.getByRole("heading", title)).toBeVisible()
  await expect(screen.getByRole("button", "Share", { visible: true })).toBeVisible()
  expect(await browser.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  )
})

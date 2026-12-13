import { expect } from "e2e"

import { test } from "./fixtures"

// The editing rules (indent stops, brace pairs, closers, selections and undo steps) are covered
// case by case in test/editor-editing.test.ts. This test checks that the real textarea routes
// Tab, Shift+Tab, brace keys, Enter and undo through those rules and keeps focus.
test("the editor indents, pairs braces and undoes its own edits", async ({ app, screen }) => {
  await app.open("/new")
  const editor = screen.getByLabel(/^Contents of /)
  await editor.fill("one\ntwo")
  await editor.press("ControlOrMeta+a")
  await editor.press("Tab")
  await expect(editor).toHaveValue("  one\n  two")
  await expect(editor).toBeFocused()
  await editor.press("Shift+Tab")
  await expect(editor).toHaveValue("one\ntwo")

  await editor.fill("")
  await editor.press("{")
  await expect(editor).toHaveValue("{}")
  await editor.press("Enter")
  await expect(editor).toHaveValue("{\n  \n}")
  await editor.press("x")
  await expect(editor).toHaveValue("{\n  x\n}")
  await editor.press("ControlOrMeta+z")
  await expect(editor).toHaveValue("{\n  \n}")
  await editor.press("ControlOrMeta+z")
  await expect(editor).toHaveValue("{}")
  await editor.press("Backspace")
  await expect(editor).toHaveValue("")
})

test("braces pair when typed with Option or AltGr keyboard modifiers", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/new")
  const editor = screen.getByLabel(/^Contents of /)
  await editor.press("Alt+{")
  await expect(editor).toHaveValue("{}")
  await editor.press("Alt+}")
  await editor.press("x")
  await expect(editor).toHaveValue("{}x")
  await editor.fill("")
  await browser.evaluate(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "{",
        ctrlKey: true,
        altKey: true,
        modifierAltGraph: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    return null
  })
  await expect(editor).toHaveValue("{}")
})

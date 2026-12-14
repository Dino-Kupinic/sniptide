import { describe, expect, test } from "bun:test"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

import { hasPageTopBar, normalizeAppPath } from "@/components/shell/nav-config"
import {
  DesktopHeaderProvider,
  PageTopBar,
  type PageTopBarProps,
} from "@/components/shell/page-header"

describe("page top bar routing", () => {
  test("normalizes ui-stress routes to their matching app paths", () => {
    expect(normalizeAppPath("/dev/ui-stress/demo/editor")).toBe("/new")
    expect(normalizeAppPath("/dev/ui-stress/demo/pastes")).toBe("/pastes")
    expect(normalizeAppPath("/pastes/abc123")).toBe("/pastes/abc123")
  })

  test("marks paste viewer and editor routes as page-owned top bars", () => {
    expect(hasPageTopBar("/new")).toBe(true)
    expect(hasPageTopBar("/pastes/abc123")).toBe(true)
    expect(hasPageTopBar("/pastes/abc123/edit")).toBe(true)
    expect(hasPageTopBar("/dev/ui-stress/demo/editor")).toBe(true)

    expect(hasPageTopBar("/dashboard")).toBe(false)
    expect(hasPageTopBar("/pastes")).toBe(false)
    expect(hasPageTopBar("/starred")).toBe(false)
    expect(hasPageTopBar("/collections/team")).toBe(false)
    expect(hasPageTopBar("/settings")).toBe(false)
  })
})

describe("PageTopBar SSR", () => {
  test("renders title and action buttons during server rendering without portals", () => {
    function TestHeader({ title, actions }: PageTopBarProps) {
      return createElement(
        "header",
        null,
        createElement("div", { "data-title": "" }, title),
        createElement("div", { "data-actions": "" }, actions),
      )
    }

    const markup = renderToStaticMarkup(
      createElement(DesktopHeaderProvider, {
        renderer: TestHeader,
        children: createElement(PageTopBar, {
          title: "My Paste",
          actions: createElement("button", { type: "button" }, "Edit"),
        }),
      }),
    )

    expect(markup).toContain('<div data-title="">My Paste</div>')
    expect(markup).toContain('<div data-actions=""><button type="button">Edit</button></div>')
  })

  test("returns empty markup outside a DesktopHeaderProvider", () => {
    const markup = renderToStaticMarkup(
      createElement(PageTopBar, {
        title: "Orphan",
        actions: createElement("button", { type: "button" }, "Save"),
      }),
    )

    expect(markup).toBe("")
  })
})

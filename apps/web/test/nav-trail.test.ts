import { describe, expect, test } from "bun:test"

import { fallbackCrumb } from "@/components/shell/nav-config"
import {
  advanceTrail,
  labelFromDocumentTitle,
  parseTrail,
  previousPage,
  type Trail,
} from "@/components/shell/nav-trail"

function start(path: string, label: string): Trail {
  return { current: { path, href: path, label }, pages: [] }
}

function visit(trail: Trail, path: string, label: string, href = path): Trail {
  const next = advanceTrail(trail, { path, href })
  return { ...next, current: { ...next.current, label } }
}

describe("navigation trail", () => {
  test("leads back to the page a paste was opened from", () => {
    const fromCollection = visit(start("/collections/notes", "Notes"), "/pastes/abc", "Fix")
    expect(previousPage(fromCollection)).toEqual({
      path: "/collections/notes",
      href: "/collections/notes",
      label: "Notes",
    })

    const fromTrash = visit(start("/trash", "Trash"), "/pastes/abc", "Fix")
    expect(previousPage(fromTrash)?.href).toBe("/trash")
  })

  test("keeps the query of the page left behind", () => {
    let trail = start("/pastes", "My pastes")
    trail = advanceTrail(trail, { path: "/pastes", href: "/pastes?sort=title" })
    trail = visit(trail, "/pastes/abc", "Fix")
    expect(previousPage(trail)?.href).toBe("/pastes?sort=title")
  })

  test("returning to a page on the trail never makes two pages lead to each other", () => {
    let trail = visit(start("/dashboard", "Dashboard"), "/collections/notes", "Notes")
    trail = visit(trail, "/pastes/abc", "Fix")
    trail = visit(trail, "/collections/notes", "Notes")
    expect(previousPage(trail)?.href).toBe("/dashboard")
    expect(trail.current.label).toBe("Notes")
  })

  test("skips the editor, so a paste leads back past its own edit screen", () => {
    let trail = visit(start("/collections/notes", "Notes"), "/pastes/abc", "Fix")
    trail = visit(trail, "/pastes/abc/edit", "Edit “Fix”")
    expect(previousPage(trail)?.href).toBe("/pastes/abc")
    trail = visit(trail, "/pastes/abc", "Fix")
    expect(previousPage(trail)?.href).toBe("/collections/notes")

    const created = visit(
      visit(start("/pastes", "My pastes"), "/new", "New paste"),
      "/pastes/x",
      "X",
    )
    expect(previousPage(created)?.href).toBe("/pastes")
  })

  test("has no previous page on arrival, so the breadcrumb uses its fallback", () => {
    expect(previousPage(start("/pastes/abc", "Fix"))).toBeNull()
    expect(previousPage(null)).toBeNull()
    expect(fallbackCrumb("/collections/notes").href).toBe("/collections")
    expect(fallbackCrumb("/secrets/abc").href).toBe("/secrets")
    expect(fallbackCrumb("/pastes").href).toBe("/dashboard")
  })

  test("labels pages by their document title", () => {
    expect(labelFromDocumentTitle("Trash · Sniptide")).toBe("Trash")
    expect(labelFromDocumentTitle("Papierkorb · Sniptide")).toBe("Papierkorb")
    expect(labelFromDocumentTitle("Sniptide")).toBe("")
  })

  test("reads only well-formed, same-origin trails from storage", () => {
    const trail = visit(start("/trash", "Trash"), "/pastes/abc", "Fix")
    expect(parseTrail(JSON.stringify(trail))).toEqual(trail)
    expect(parseTrail("not json")).toBeNull()
    expect(parseTrail(null)).toBeNull()
    const hostile = {
      current: trail.current,
      pages: [{ path: "/x", href: "//evil.example", label: "X" }],
    }
    expect(parseTrail(JSON.stringify(hostile))?.pages).toEqual([])
  })
})

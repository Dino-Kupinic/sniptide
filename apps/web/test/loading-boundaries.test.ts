import { describe, expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import path from "node:path"

const appDir = path.join(import.meta.dir, "..", "app")

function hasPageBelow(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((entry) => {
    if (!entry.isDirectory()) return false
    const child = path.join(dir, entry.name)
    return readdirSync(child).some((name) => /^page\.tsx?$/.test(name)) || hasPageBelow(child)
  })
}

function loadingFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return loadingFiles(full)
    return entry.name === "loading.tsx" ? [full] : []
  })
}

describe("loading boundaries", () => {
  const fallback = path.join(appDir, "(app)", "loading.tsx")

  test("each loading state wraps only its own screen", () => {
    const shared = loadingFiles(path.join(appDir, "(app)"))
      .filter((file) => file !== fallback && hasPageBelow(path.dirname(file)))
      .map((file) => path.relative(appDir, file))
    expect(shared).toEqual([])
  })
})

import "server-only"

import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

// Reads 4:3 country flag SVGs from flag-icons on demand on the server instead of importing the
// full flag-icons CSS, keeping 500+ unused flag SVGs out of .next/static/media and client CSS.
const FLAG_CODE_RE = /^[a-z]{2}(?:-[a-z]{2,3})?$/
const cache = new Map<string, string | null>()
let flagsDir: string | null | undefined

function resolveFlagsDir(): string | null {
  if (flagsDir !== undefined) return flagsDir
  try {
    const req = createRequire(import.meta.url)
    const pkgPath = req.resolve("flag-icons/package.json")
    flagsDir = path.join(path.dirname(pkgPath), "flags", "4x3")
  } catch {
    flagsDir = null
  }
  return flagsDir
}

export function flagSvgDataUri(code: string): string | null {
  const normalized = code.toLowerCase()
  if (!FLAG_CODE_RE.test(normalized)) return null
  const cached = cache.get(normalized)
  if (cached !== undefined) return cached
  const dir = resolveFlagsDir()
  if (!dir) return null
  try {
    const svg = readFileSync(path.join(dir, `${normalized}.svg`))
    const uri = `data:image/svg+xml;base64,${svg.toString("base64")}`
    cache.set(normalized, uri)
    return uri
  } catch {
    cache.set(normalized, null)
    return null
  }
}

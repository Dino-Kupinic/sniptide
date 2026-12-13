import { execFileSync, spawnSync } from "node:child_process"
import { globSync } from "node:fs"
import path from "node:path"

import { selectTests } from "./ci-plan.mjs"

export function planVerification(paths, allSpecs, { skipCheck = false } = {}) {
  const commands = []
  if (!skipCheck) {
    commands.push(["run", "check"], ["run", "check:unused"])
  }

  if (!paths || paths.length === 0) {
    return {
      changedFiles: [],
      full: false,
      commands,
    }
  }

  const selection = selectTests(paths, allSpecs)
  const touchesDocs = paths.some((file) => file.startsWith("apps/docs/"))
  const touchesAdmin = paths.some((file) => file.startsWith("apps/admin/"))
  const touchesScripts = paths.some((file) => file.startsWith("scripts/"))

  if (selection.shared) {
    commands.push(["run", "test:contracts"], ["run", "test:mcp"])
  }
  if (selection.cli) {
    commands.push(["run", "test:cli"])
  }
  if (selection.shared || selection.web || selection.cli || touchesDocs) {
    commands.push(["run", "test:docs"])
  }
  if (selection.web) {
    commands.push(["run", "test:web"])
  }
  if (selection.web || touchesAdmin) {
    commands.push(["run", "test:admin"])
  }
  if (selection.sdk) {
    commands.push(["run", "test:sdk"])
  }
  if (selection.extension) {
    commands.push(["run", "test:extension"])
  }
  if (selection.vscode) {
    commands.push(["run", "test:vscode"])
  }
  if (selection.raycast) {
    commands.push(["run", "test:raycast"])
  }
  if (touchesScripts) {
    commands.push(["run", "test:scripts"])
  }
  if (touchesDocs || selection.shared) {
    commands.push(["--filter", "docs", "build"])
  }

  const full =
    selection.cli &&
    selection.extension &&
    selection.raycast &&
    selection.sdk &&
    selection.shared &&
    selection.vscode &&
    selection.web

  return {
    changedFiles: [...paths].sort((a, b) => a.localeCompare(b)),
    full,
    commands,
  }
}

function gitLines(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  } catch {
    return []
  }
}

function collectChangedFiles(rootDir, baseRef) {
  const files = new Set()
  const base = baseRef || "origin/main"
  for (const file of gitLines(["diff", "--name-only", `${base}...HEAD`], rootDir)) files.add(file)
  for (const file of gitLines(["diff", "--name-only"], rootDir)) files.add(file)
  for (const file of gitLines(["diff", "--name-only", "--cached"], rootDir)) files.add(file)
  for (const file of gitLines(["ls-files", "--others", "--exclude-standard"], rootDir)) {
    files.add(file)
  }
  return [...files].sort((a, b) => a.localeCompare(b))
}

function parseArgs(argv) {
  const options = { dryRun: false, json: false, skipCheck: false, base: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === "--dry-run") options.dryRun = true
    else if (arg === "--json") options.json = true
    else if (arg === "--skip-check") options.skipCheck = true
    else if (arg === "--base" && argv[i + 1]) {
      options.base = argv[i + 1]
      i += 1
    }
  }
  return options
}

if (import.meta.main) {
  const options = parseArgs(process.argv.slice(2))
  const rootDir = path.resolve(import.meta.dirname, "..")
  const allSpecs = globSync("tests/**/*.e2e.ts", { cwd: path.join(rootDir, "apps/web") }).sort()
  const changed = collectChangedFiles(rootDir, options.base)
  const plan = planVerification(changed, allSpecs, { skipCheck: options.skipCheck })

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          ...plan,
          commands: plan.commands.map((args) => `bun ${args.join(" ")}`),
        },
        null,
        2,
      ),
    )
    if (options.dryRun) process.exit(0)
  } else {
    console.log(
      `Changed files (${plan.changedFiles.length}), running ${plan.commands.length} step(s):`,
    )
    for (const args of plan.commands) {
      console.log(`  bun ${args.join(" ")}`)
    }
  }

  if (options.dryRun) process.exit(0)

  const bunBin = process.execPath
  for (const args of plan.commands) {
    if (!options.json) console.log(`\n==> bun ${args.join(" ")}`)
    const result = spawnSync(bunBin, args, { cwd: rootDir, stdio: "inherit" })
    if (result.status !== 0) {
      process.exit(result.status ?? 1)
    }
  }
}

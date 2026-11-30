import { randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

export function setEnvValue(content, key, value) {
  const pattern = new RegExp(`^(${key}=).*$`, "m")
  if (pattern.test(content)) {
    return content.replace(pattern, `$1${value}`)
  }
  const suffix = content.endsWith("\n") || content.length === 0 ? "" : "\n"
  return `${content}${suffix}${key}=${value}\n`
}

export function runSetup(rootDir, { dryRun = false, check = false } = {}) {
  const secret = randomBytes(32).toString("hex")
  const actions = []

  const rootEnvPath = path.join(rootDir, ".env")
  const webEnvExamplePath = path.join(rootDir, "apps/web/.env.example")
  const webEnvLocalPath = path.join(rootDir, "apps/web/.env.local")

  if (existsSync(rootEnvPath)) {
    actions.push({ file: ".env", status: "kept" })
  } else {
    actions.push({ file: ".env", status: check ? "missing" : "created" })
    if (!dryRun && !check) {
      writeFileSync(rootEnvPath, `BETTER_AUTH_SECRET=${secret}\n`, "utf8")
    }
  }

  if (existsSync(webEnvLocalPath)) {
    actions.push({ file: "apps/web/.env.local", status: "kept" })
  } else if (!existsSync(webEnvExamplePath)) {
    actions.push({
      file: "apps/web/.env.local",
      status: "error",
      detail: "apps/web/.env.example missing",
    })
  } else {
    actions.push({ file: "apps/web/.env.local", status: check ? "missing" : "created" })
    if (!dryRun && !check) {
      const template = readFileSync(webEnvExamplePath, "utf8")
      const populated = setEnvValue(template, "BETTER_AUTH_SECRET", secret)
      writeFileSync(webEnvLocalPath, populated, "utf8")
    }
  }

  const ok = actions.every((action) => action.status === "kept" || action.status === "created")
  return { ok, actions }
}

if (import.meta.main) {
  const dryRun = process.argv.includes("--dry-run")
  const check = process.argv.includes("--check")
  const rootDir = path.resolve(import.meta.dirname, "..")
  const result = runSetup(rootDir, { dryRun, check })

  for (const action of result.actions) {
    const suffix = action.detail ? ` (${action.detail})` : ""
    console.log(`${action.status.toUpperCase()}: ${action.file}${suffix}`)
  }

  if (result.ok && !check && !dryRun) {
    console.log("Next: start Postgres with `docker compose up -d db`, then run `bun dev`.")
  }
  process.exit(result.ok ? 0 : 1)
}

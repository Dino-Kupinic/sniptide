import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import net from "node:net"
import path from "node:path"

export function parseSemver(raw) {
  const match = String(raw ?? "").match(/(\d+)\.(\d+)\.(\d+)/)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

export function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

export function satisfiesMinVersion(actualRaw, minRaw) {
  const actual = parseSemver(actualRaw)
  const min = parseSemver(minRaw)
  if (!actual || !min) return false
  return compareSemver(actual, min) >= 0
}

export function parseEnvFile(content) {
  const values = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[key] = value
  }
  return values
}

export function parsePostgresTarget(databaseUrl) {
  if (!databaseUrl) return { host: "127.0.0.1", port: 5432 }
  try {
    const url = new URL(databaseUrl)
    return {
      host: url.hostname || "127.0.0.1",
      port: url.port ? Number(url.port) : 5432,
    }
  } catch {
    return { host: "127.0.0.1", port: 5432 }
  }
}

function readCommandVersion(bin, args = ["--version"]) {
  try {
    return execFileSync(bin, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim()
  } catch {
    return null
  }
}

function checkTcpPort(host, port, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port })
    let settled = false
    const done = (ok) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false))
    socket.once("error", () => done(false))
  })
}

export function checkEnvSecret(filePath, label) {
  if (!existsSync(filePath)) {
    return {
      name: label,
      status: "warn",
      detail: `Missing ${path.basename(filePath)}. Run \`bun run setup\` to create it.`,
    }
  }
  const env = parseEnvFile(readFileSync(filePath, "utf8"))
  const secret = env.BETTER_AUTH_SECRET ?? ""
  if (secret.length < 32) {
    return {
      name: label,
      status: "warn",
      detail: `BETTER_AUTH_SECRET is missing or shorter than 32 chars in ${filePath}. Run \`bun run setup\`.`,
    }
  }
  return { name: label, status: "pass", detail: "present with BETTER_AUTH_SECRET" }
}

export async function runDoctor(rootDir) {
  const pkg = JSON.parse(readFileSync(path.join(rootDir, "package.json"), "utf8"))
  const checks = []

  const expectedBun = pkg.packageManager?.replace(/^bun@/, "") ?? "1.0.0"
  const actualBun = typeof Bun !== "undefined" ? Bun.version : readCommandVersion("bun")
  if (!actualBun) {
    checks.push({ name: "bun", status: "fail", detail: "bun not found on PATH" })
  } else if (!satisfiesMinVersion(actualBun, expectedBun)) {
    checks.push({
      name: "bun",
      status: "warn",
      detail: `found ${actualBun}, package.json expects bun@${expectedBun}`,
    })
  } else {
    checks.push({ name: "bun", status: "pass", detail: actualBun })
  }

  const expectedNode = (pkg.engines?.node ?? ">=24.8.0").replace(/^>=/, "")
  const actualNode = readCommandVersion("node")
  if (!actualNode) {
    checks.push({ name: "node", status: "fail", detail: "node not found on PATH" })
  } else if (!satisfiesMinVersion(actualNode, expectedNode)) {
    checks.push({
      name: "node",
      status: "fail",
      detail: `found ${actualNode}, requires >=${expectedNode}`,
    })
  } else {
    checks.push({ name: "node", status: "pass", detail: actualNode })
  }

  checks.push(checkEnvSecret(path.join(rootDir, ".env"), "root .env"))
  const webEnvPath = path.join(rootDir, "apps/web/.env.local")
  checks.push(checkEnvSecret(webEnvPath, "apps/web/.env.local"))

  let databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl && existsSync(webEnvPath)) {
    databaseUrl = parseEnvFile(readFileSync(webEnvPath, "utf8")).DATABASE_URL
  }
  const pgTarget = parsePostgresTarget(databaseUrl)
  const pgReachable = await checkTcpPort(pgTarget.host, pgTarget.port)
  checks.push({
    name: "postgres",
    status: pgReachable ? "pass" : "warn",
    detail: pgReachable
      ? `listening on ${pgTarget.host}:${pgTarget.port}`
      : `not reachable on ${pgTarget.host}:${pgTarget.port} (run \`docker compose up -d db\` for app or integration tests)`,
  })

  const raycastModules = path.join(rootDir, "plugins/raycast/node_modules")
  checks.push({
    name: "raycast deps",
    status: existsSync(raycastModules) ? "pass" : "warn",
    detail: existsSync(raycastModules)
      ? "installed"
      : "not installed yet (`bun run test:raycast` installs them on first run)",
  })

  const graphifyBin = readCommandVersion("graphify", ["--version"])
  if (graphifyBin) {
    const graphFile = path.join(rootDir, "graphify-out/graph.json")
    checks.push({
      name: "graphify",
      status: existsSync(graphFile) ? "pass" : "warn",
      detail: existsSync(graphFile)
        ? "graphify-out/graph.json present"
        : "graphify installed but graphify-out/graph.json is missing (run `graphify update .`)",
    })
  }

  const ok = checks.every((check) => check.status !== "fail")
  return { ok, checks }
}

if (import.meta.main) {
  const json = process.argv.includes("--json")
  const rootDir = path.resolve(import.meta.dirname, "..")
  const result = await runDoctor(rootDir)

  if (json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    const icons = { pass: "PASS", warn: "WARN", fail: "FAIL" }
    for (const check of result.checks) {
      console.log(`[${icons[check.status]}] ${check.name}: ${check.detail}`)
    }
  }
  process.exit(result.ok ? 0 : 1)
}

import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

import {
  checkEnvSecret,
  parseEnvFile,
  parsePostgresTarget,
  parseSemver,
  satisfiesMinVersion,
} from "./doctor.mjs"

test("semver parsing and minimum version checks handle v-prefixed and plain versions", () => {
  assert.deepEqual(parseSemver("v24.8.0"), [24, 8, 0])
  assert.deepEqual(parseSemver("1.4.4"), [1, 4, 4])
  assert.equal(parseSemver("not-a-version"), null)
  assert.equal(satisfiesMinVersion("v24.8.0", "24.8.0"), true)
  assert.equal(satisfiesMinVersion("v25.0.0", "24.8.0"), true)
  assert.equal(satisfiesMinVersion("v24.7.9", "24.8.0"), false)
})

test("parseEnvFile ignores comments and strips matching quotes", () => {
  const parsed = parseEnvFile(
    [
      "# comment",
      'BETTER_AUTH_SECRET="abc123"',
      "DATABASE_URL='postgres://localhost/db'",
      "EMPTY=",
    ].join("\n"),
  )
  assert.equal(parsed.BETTER_AUTH_SECRET, "abc123")
  assert.equal(parsed.DATABASE_URL, "postgres://localhost/db")
  assert.equal(parsed.EMPTY, "")
})

test("parsePostgresTarget extracts host and port with sensible defaults", () => {
  assert.deepEqual(parsePostgresTarget(undefined), { host: "127.0.0.1", port: 5432 })
  assert.deepEqual(parsePostgresTarget("postgres://user:pass@db.local:5433/sniptide"), {
    host: "db.local",
    port: 5433,
  })
  assert.deepEqual(parsePostgresTarget("not a url"), { host: "127.0.0.1", port: 5432 })
})

test("checkEnvSecret reports missing, short, and valid secrets", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sniptide-doctor-"))
  try {
    const envPath = path.join(dir, ".env")
    assert.equal(checkEnvSecret(envPath, "root .env").status, "warn")

    writeFileSync(envPath, "BETTER_AUTH_SECRET=short\n", "utf8")
    assert.equal(checkEnvSecret(envPath, "root .env").status, "warn")

    writeFileSync(envPath, `BETTER_AUTH_SECRET=${"a".repeat(64)}\n`, "utf8")
    assert.equal(checkEnvSecret(envPath, "root .env").status, "pass")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

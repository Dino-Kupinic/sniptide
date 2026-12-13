import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { test } from "node:test"

import { runSetup, setEnvValue } from "./setup.mjs"

test("setEnvValue replaces existing keys and appends missing keys", () => {
  assert.equal(
    setEnvValue("BETTER_AUTH_SECRET=\nPORT=3000\n", "BETTER_AUTH_SECRET", "xyz"),
    "BETTER_AUTH_SECRET=xyz\nPORT=3000\n",
  )
  assert.equal(
    setEnvValue("PORT=3000\n", "BETTER_AUTH_SECRET", "xyz"),
    "PORT=3000\nBETTER_AUTH_SECRET=xyz\n",
  )
})

test("runSetup creates missing env files with a shared secret and keeps existing files", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sniptide-setup-"))
  try {
    mkdirSync(path.join(dir, "apps/web"), { recursive: true })
    writeFileSync(
      path.join(dir, "apps/web/.env.example"),
      "BETTER_AUTH_SECRET=\nDATABASE_URL=postgres://localhost:5432/sniptide\n",
      "utf8",
    )

    const dry = runSetup(dir, { check: true })
    assert.equal(dry.ok, false)

    const first = runSetup(dir)
    assert.equal(first.ok, true)
    assert.deepEqual(
      first.actions.map((a) => a.status),
      ["created", "created"],
    )

    const rootEnv = readFileSync(path.join(dir, ".env"), "utf8")
    const webEnv = readFileSync(path.join(dir, "apps/web/.env.local"), "utf8")
    const secretMatch = rootEnv.match(/^BETTER_AUTH_SECRET=([0-9a-f]{64})$/m)
    assert.ok(secretMatch)
    assert.ok(webEnv.includes(`BETTER_AUTH_SECRET=${secretMatch[1]}`))

    const second = runSetup(dir)
    assert.equal(second.ok, true)
    assert.deepEqual(
      second.actions.map((a) => a.status),
      ["kept", "kept"],
    )
    assert.equal(readFileSync(path.join(dir, ".env"), "utf8"), rootEnv)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

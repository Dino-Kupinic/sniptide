import assert from "node:assert/strict"
import { test } from "node:test"

import { planVerification } from "./verify-changed.mjs"

const specs = ["tests/auth.e2e.ts", "tests/editor.e2e.ts"]

test("empty diff runs only static checks", () => {
  const plan = planVerification([], specs)
  assert.deepEqual(plan.commands, [
    ["run", "check"],
    ["run", "check:unused"],
  ])
  assert.equal(plan.full, false)
})

test("isolated docs change skips app suites and builds docs", () => {
  const plan = planVerification(["apps/docs/content/docs/cli.mdx"], specs, { skipCheck: true })
  assert.deepEqual(plan.commands, [
    ["run", "test:docs"],
    ["--filter", "docs", "build"],
  ])
  assert.equal(plan.full, false)
})

test("CLI change runs CLI, docs drift, web, and admin tests without extension or SDK suites", () => {
  const plan = planVerification(["packages/cli/src/cli.ts"], specs, { skipCheck: true })
  assert.deepEqual(plan.commands, [
    ["run", "test:cli"],
    ["run", "test:docs"],
    ["run", "test:web"],
    ["run", "test:admin"],
  ])
  assert.equal(plan.full, false)
})

test("script change includes script tests", () => {
  const plan = planVerification(["scripts/doctor.mjs"], specs, { skipCheck: true })
  assert.ok(plan.commands.some((cmd) => cmd.join(" ") === "run test:scripts"))
})

test("extension-only change runs only extension suite", () => {
  const plan = planVerification(["apps/extension/src/background.ts"], specs, { skipCheck: true })
  assert.deepEqual(plan.commands, [["run", "test:extension"]])
  assert.equal(plan.full, false)
})

import { expect, test } from "bun:test"

import { pasteState, restoredFields } from "@/lib/pastes/lifecycle"

// An exhaustive model check of the paste lifecycle under concurrency. Every interleaving of two
// Restores, two reveals and a trash is explored from a burn-after-read paste in the trash, and
// each reached state must satisfy:
//
//   - a burn-after-read paste is read through its link at most once
//   - a burned paste is in the trash (burnedAt implies deletedAt)
//
// Restore is modelled as the code runs it: a read of the row, then a write. Reveal and trash each
// run as one step, because both lock the row for their whole transaction.

interface Row {
  deletedAt: Date | null
  burnedAt: Date | null
  expiresAt: Date | null
  burnAfterRead: boolean
  visibility: "public" | "unlisted" | "private"
  reads: number
}

type Step = (row: Row, local: { seen?: Row }) => Row
type Process = Step[]

const now = new Date(0)

function reveal(): Process {
  return [
    (row) =>
      pasteState(row, 1) === "live" && row.burnAfterRead && row.visibility !== "private"
        ? { ...row, reads: row.reads + 1, deletedAt: now, burnedAt: now }
        : row,
  ]
}

function trash(): Process {
  return [(row) => (row.deletedAt ? row : { ...row, deletedAt: now })]
}

// Decides the restored fields from a row read before the write, without a lock.
function staleRestore(): Process {
  return [
    (row, local) => {
      local.seen = row
      return row
    },
    (row, local) =>
      local.seen?.deletedAt && row.deletedAt ? { ...row, ...restoredFields(local.seen) } : row,
  ]
}

// Decides the restored fields from the row it holds locked, as `restorePaste` does.
function lockedRestore(): Process {
  return [
    (row, local) => {
      local.seen = row
      return row
    },
    (row) => (row.deletedAt ? { ...row, ...restoredFields(row) } : row),
  ]
}

const readOnce = (row: Row) => row.reads <= 1
const burnedInTrash = (row: Row) => !row.burnedAt || row.deletedAt !== null

function explore(
  processes: Process[],
  start: Row,
  invariant = (row: Row) => readOnce(row) && burnedInTrash(row),
) {
  const violations: string[][] = []
  const visit = (row: Row, pcs: number[], locals: { seen?: Row }[], trace: string[]) => {
    if (!invariant(row)) {
      violations.push(trace)
      return
    }
    processes.forEach((process, index) => {
      const pc = pcs[index] ?? 0
      const step = process[pc]
      if (!step) return
      const nextLocals = locals.map((local) => ({ ...local }))
      const next = step(row, nextLocals[index] ?? {})
      const nextPcs = [...pcs]
      nextPcs[index] = pc + 1
      visit(next, nextPcs, nextLocals, [...trace, `p${index}.${pc}`])
    })
  }
  visit(
    start,
    processes.map(() => 0),
    processes.map(() => ({})),
    [],
  )
  return violations
}

const trashedBurnPaste: Row = {
  deletedAt: now,
  burnedAt: null,
  expiresAt: null,
  burnAfterRead: true,
  visibility: "unlisted",
  reads: 0,
}

test("a Restore that trusts a row read before its write lets a burn paste be read twice", () => {
  const processes = [staleRestore(), staleRestore(), reveal(), reveal(), trash()]
  const shortest = (violations: string[][]) =>
    violations.reduce((a, b) => (b.length < a.length ? b : a))
  // Both Restores read the trashed row, one restores it, a visitor burns it, and the other
  // restores it with the fields of a trashed paste: live, burned, burn after read still on.
  expect(shortest(explore(processes, trashedBurnPaste, burnedInTrash))).toEqual([
    "p0.0",
    "p1.0",
    "p0.1",
    "p2.0",
    "p1.1",
  ])
  // The next visitor reads it a second time.
  expect(shortest(explore(processes, trashedBurnPaste, readOnce))).toEqual([
    "p0.0",
    "p1.0",
    "p0.1",
    "p2.0",
    "p1.1",
    "p3.0",
  ])
})

test("a Restore that decides from the locked row keeps every burn paste to one read", () => {
  expect(
    explore([lockedRestore(), lockedRestore(), reveal(), reveal(), trash()], trashedBurnPaste),
  ).toEqual([])
  expect(
    explore([lockedRestore(), lockedRestore(), reveal(), reveal(), trash()], {
      ...trashedBurnPaste,
      deletedAt: null,
    }),
  ).toEqual([])
})

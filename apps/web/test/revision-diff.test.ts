import { expect, test } from "bun:test"

import { diffLines } from "../lib/pastes/revision-diff"

test("keeps unchanged lines and identifies insertions and removals", () => {
  expect(diffLines("one\ntwo\nthree", "one\nnew\nthree")).toEqual([
    { kind: "same", text: "one" },
    { kind: "removed", text: "two" },
    { kind: "added", text: "new" },
    { kind: "same", text: "three" },
  ])
})
test("handles added and removed files, empty content, and trailing newlines", () => {
  for (const [a, b] of [
    ["", "added\n"],
    ["removed", ""],
    ["", ""],
    ["a\n", "a"],
    ["x\nx", "x"],
  ] as const) {
    const diff = diffLines(a, b)
    expect(
      diff
        .filter((l) => l.kind !== "added")
        .map((l) => l.text)
        .join("\n"),
    ).toBe(a)
    expect(
      diff
        .filter((l) => l.kind !== "removed")
        .map((l) => l.text)
        .join("\n"),
    ).toBe(b)
  }
})
test("bounds work for large files without losing content", () => {
  const a = "old\n".repeat(600),
    b = "new\n".repeat(600)
  const diff = diffLines(a, b)
  expect(
    diff
      .filter((l) => l.kind !== "added")
      .map((l) => l.text)
      .join("\n"),
  ).toBe(a)
  expect(
    diff
      .filter((l) => l.kind !== "removed")
      .map((l) => l.text)
      .join("\n"),
  ).toBe(b)
})

test("prefers removals on a tie following an unchanged prefix", () => {
  expect(diffLines("prefix\na\nb", "prefix\nb\na")).toEqual([
    { kind: "same", text: "prefix" },
    { kind: "removed", text: "a" },
    { kind: "same", text: "b" },
    { kind: "added", text: "a" },
  ])
})

test("computes an exact minimal diff quickly on multi-thousand-line files", () => {
  const beforeLines = Array.from({ length: 2000 }, (_, i) => `export const line_${i} = ${i};`)
  const afterLines = [...beforeLines]
  afterLines[100] = "export const line_100 = 999;"
  afterLines[900] = "export const line_900 = 888;"
  afterLines.splice(1500, 0, "// inserted line")
  const before = beforeLines.join("\n")
  const after = afterLines.join("\n")

  const started = performance.now()
  const diff = diffLines(before, after)
  const elapsedMs = performance.now() - started

  expect(elapsedMs).toBeLessThan(100)
  expect(diff.filter((l) => l.kind === "same")).toHaveLength(1998)
  expect(diff.filter((l) => l.kind === "removed")).toHaveLength(2)
  expect(diff.filter((l) => l.kind === "added")).toHaveLength(3)
  expect(
    diff
      .filter((l) => l.kind !== "added")
      .map((l) => l.text)
      .join("\n"),
  ).toBe(before)
  expect(
    diff
      .filter((l) => l.kind !== "removed")
      .map((l) => l.text)
      .join("\n"),
  ).toBe(after)
})

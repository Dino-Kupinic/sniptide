export type DiffLine = { kind: "same" | "added" | "removed"; text: string }

function buildLcsScores(a: string[], b: string[], start: number) {
  const stride = b.length - start + 1
  const scores = new Uint16Array((a.length - start + 1) * stride)
  for (let row = a.length - 1; row >= start; row--) {
    const offset = (row - start) * stride
    for (let col = b.length - 1; col >= start; col--) {
      const cell = offset + col - start
      scores[cell] =
        a[row] === b[col]
          ? 1 + (scores[cell + stride + 1] ?? 0)
          : Math.max(scores[cell + stride] ?? 0, scores[cell + 1] ?? 0)
    }
  }
  return { scores, stride }
}

function walkLcsDiff(options: { a: string[]; b: string[]; start: number; lines: DiffLine[] }): {
  i: number
  j: number
} {
  const { a, b, start, lines } = options
  const { scores, stride } = buildLcsScores(a, b, start)
  let i = start
  let j = start
  while (i < a.length && j < b.length) {
    const cell = (i - start) * stride + j - start
    if (a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i++] ?? "" })
      j++
    } else if ((scores[cell + stride] ?? 0) >= (scores[cell + 1] ?? 0)) {
      lines.push({ kind: "removed", text: a[i++] ?? "" })
    } else {
      lines.push({ kind: "added", text: b[j++] ?? "" })
    }
  }
  return { i, j }
}

function pushCommonPrefix(a: string[], b: string[], lines: DiffLine[]) {
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) {
    lines.push({ kind: "same", text: a[i++] ?? "" })
  }
  return i
}

export function diffLines(before: string, after: string): DiffLine[] {
  if (before === after) return before.split("\n").map((text) => ({ kind: "same", text }))
  const a = before === "" ? [] : before.split("\n")
  const b = after === "" ? [] : after.split("\n")
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  if (a.length * b.length <= 250000) {
    i = pushCommonPrefix(a, b, lines)
    j = i
    if (i < a.length && j < b.length) {
      ;({ i, j } = walkLcsDiff({ a, b, start: i, lines }))
    }
  }
  while (i < a.length) lines.push({ kind: "removed", text: a[i++] ?? "" })
  while (j < b.length) lines.push({ kind: "added", text: b[j++] ?? "" })
  return lines
}

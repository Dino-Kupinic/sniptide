export type DiffLine = { kind: "same" | "added" | "removed"; text: string }

// Edit-distance ceiling for Myers diff so degenerate huge completely-rewritten inputs stay
// strictly bounded while realistic edits on multi-thousand-line files compute an exact minimal diff.
const MAX_EDIT_DISTANCE = 2048

interface DiffSlice {
  a: string[]
  b: string[]
  start: number
  n: number
  m: number
}

function chooseStartX(v: Int32Array, offset: number, d: number, k: number): number {
  const left = v[offset + k - 1] ?? 0
  const right = v[offset + k + 1] ?? 0
  return k === -d || (k !== d && left < right) ? right : left + 1
}

function findMyersTrace(slice: DiffSlice): { trace: Int32Array[]; foundD: number } | null {
  const { a, b, start, n, m } = slice
  const max = Math.min(n + m, MAX_EDIT_DISTANCE)
  const v = new Int32Array(2 * max + 1)
  const trace: Int32Array[] = []

  for (let d = 0; d <= max; d++) {
    const snap = new Int32Array(2 * d + 1)
    for (let k = -d; k <= d; k += 2) {
      let x = chooseStartX(v, max, d, k)
      let y = x - k
      while (x < n && y < m && a[start + x] === b[start + y]) {
        x++
        y++
      }
      v[max + k] = x
      snap[k + d] = x
      if (x >= n && y >= m) {
        trace.push(snap)
        return { trace, foundD: d }
      }
    }
    trace.push(snap)
  }
  return null
}

function prevDiagonal(prev: Int32Array, d: number, k: number): number {
  const prevD = d - 1
  const left = prev[k - 1 + prevD] ?? 0
  const right = prev[k + 1 + prevD] ?? 0
  return k === -d || (k !== d && left < right) ? k + 1 : k - 1
}

function pushReverseSnake(
  reversed: DiffLine[],
  slice: DiffSlice,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  let { x, y } = from
  while (x > to.x && y > to.y) {
    x--
    y--
    reversed.push({ kind: "same", text: slice.a[slice.start + x] ?? "" })
  }
  return { x, y }
}

function backtrackMyers(slice: DiffSlice, trace: Int32Array[], foundD: number): DiffLine[] {
  const reversed: DiffLine[] = []
  let pos = { x: slice.n, y: slice.m }
  for (let d = foundD; d > 0; d--) {
    const prev = trace[d - 1]
    if (!prev) break
    const prevK = prevDiagonal(prev, d, pos.x - pos.y)
    const prevX = prev[prevK + d - 1] ?? 0
    const prevY = prevX - prevK
    pos = pushReverseSnake(reversed, slice, pos, { x: prevX, y: prevY })
    if (pos.x === prevX) {
      pos.y--
      reversed.push({ kind: "added", text: slice.b[slice.start + pos.y] ?? "" })
    } else {
      pos.x--
      reversed.push({ kind: "removed", text: slice.a[slice.start + pos.x] ?? "" })
    }
  }
  pushReverseSnake(reversed, slice, pos, { x: 0, y: 0 })
  reversed.reverse()
  return reversed
}

function pushRange(
  lines: DiffLine[],
  source: string[],
  kind: DiffLine["kind"],
  bounds: { from: number; to: number },
) {
  for (let i = bounds.from; i < bounds.to; i++) {
    lines.push({ kind, text: source[i] ?? "" })
  }
}

function appendMiddleDiff(lines: DiffLine[], slice: DiffSlice) {
  const { a, b, start, n, m } = slice
  if (n === 0) {
    pushRange(lines, b, "added", { from: start, to: start + m })
    return
  }
  if (m === 0) {
    pushRange(lines, a, "removed", { from: start, to: start + n })
    return
  }
  const found = findMyersTrace(slice)
  if (found) {
    for (const item of backtrackMyers(slice, found.trace, found.foundD)) lines.push(item)
    return
  }
  pushRange(lines, a, "removed", { from: start, to: start + n })
  pushRange(lines, b, "added", { from: start, to: start + m })
}

export function diffLines(before: string, after: string): DiffLine[] {
  if (before === after) return before.split("\n").map((text) => ({ kind: "same", text }))
  const a = before === "" ? [] : before.split("\n")
  const b = after === "" ? [] : after.split("\n")

  let start = 0
  const minLen = Math.min(a.length, b.length)
  while (start < minLen && a[start] === b[start]) start++

  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }

  const lines: DiffLine[] = []
  pushRange(lines, a, "same", { from: 0, to: start })
  appendMiddleDiff(lines, { a, b, start, n: endA - start, m: endB - start })
  pushRange(lines, a, "same", { from: endA, to: a.length })
  return lines
}

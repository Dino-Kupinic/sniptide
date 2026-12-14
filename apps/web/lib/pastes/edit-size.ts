const LARGE_EDIT_SHARE = 0.5
const LARGE_EDIT_MIN_CHARS = 300

type Text = { name: string; content: string }

function addLineDeltas(counts: Map<string, number>, content: string, delta: 1 | -1) {
  let start = 0
  for (;;) {
    const end = content.indexOf("\n", start)
    const line = end === -1 ? content.slice(start) : content.slice(start, end)
    counts.set(line, (counts.get(line) ?? 0) + delta)
    if (end === -1) break
    start = end + 1
  }
}

function diffFileContents(beforeList: string[], afterList: string[]): number {
  if (beforeList.length === 1 && afterList.length === 1 && beforeList[0] === afterList[0]) {
    return 0
  }
  const counts = new Map<string, number>()
  for (const content of beforeList) addLineDeltas(counts, content, 1)
  for (const content of afterList) addLineDeltas(counts, content, -1)
  let changed = 0
  for (const [line, delta] of counts) {
    if (delta !== 0) changed += Math.abs(delta) * (line.length + 1)
  }
  return changed
}

function indexFiles(files: Text[]) {
  const byName = new Map<string, string[]>()
  let total = 0
  for (const file of files) {
    total += file.content.length + 1
    const list = byName.get(file.name)
    if (list) list.push(file.content)
    else byName.set(file.name, [file.content])
  }
  return { byName, total }
}

function sumWeights(contents: string[]) {
  let sum = 0
  for (const content of contents) sum += content.length + 1
  return sum
}

export function isLargeEdit(before: Text[], after: Text[]): boolean {
  if (before === after) return false
  const old = indexFiles(before)
  const next = indexFiles(after)
  const total = old.total + next.total
  if (total === 0) return false

  let changed = 0
  for (const [name, oldContents] of old.byName) {
    const nextContents = next.byName.get(name)
    changed += nextContents ? diffFileContents(oldContents, nextContents) : sumWeights(oldContents)
  }
  for (const [name, nextContents] of next.byName) {
    if (!old.byName.has(name)) changed += sumWeights(nextContents)
  }

  return changed >= LARGE_EDIT_MIN_CHARS && changed / total >= LARGE_EDIT_SHARE
}

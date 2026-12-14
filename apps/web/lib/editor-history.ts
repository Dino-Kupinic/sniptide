export interface Snapshot {
  value: string
  selectionStart: number
  selectionEnd: number
  selectionDirection?: "forward" | "backward" | "none"
}

export type EditKind = "insert" | "delete" | "other"

export interface History {
  past: Snapshot[]
  present: Snapshot

  future: Snapshot[]
  lastKind: EditKind
  lastAt: number
}

export const GROUP_MS = 1000

export const MAX_STEPS = 200

export function createHistory(value: string): History {
  return {
    past: [],
    present: { value, selectionStart: value.length, selectionEnd: value.length },
    future: [],
    lastKind: "other",
    lastAt: 0,
  }
}

export function editKind(inputType: string | undefined): EditKind {
  if (!inputType) return "other"
  if (inputType === "insertText" || inputType === "insertCompositionText") return "insert"
  if (inputType === "deleteContentBackward" || inputType === "deleteContentForward") return "delete"
  return "other"
}

function continues(present: Snapshot, next: Snapshot) {
  const caretBefore = next.selectionStart - (next.value.length - present.value.length)
  return caretBefore === present.selectionEnd || next.selectionStart === present.selectionEnd
}

export function record(history: History, next: Snapshot, kind: EditKind, now: number): History {
  const { present } = history
  if (next.value === present.value) {
    const moved =
      next.selectionStart !== present.selectionStart || next.selectionEnd !== present.selectionEnd
    return { ...history, present: next, lastKind: moved ? "other" : history.lastKind }
  }

  const joins =
    kind !== "other" &&
    kind === history.lastKind &&
    now - history.lastAt < GROUP_MS &&
    continues(present, next)

  const past = joins ? history.past : [...history.past, present].slice(-MAX_STEPS)
  return { past, present: next, future: [], lastKind: kind, lastAt: now }
}

export function canUndo(history: History) {
  return history.past.length > 0
}

export function canRedo(history: History) {
  return history.future.length > 0
}

export function undo(history: History): History {
  const previous = history.past.at(-1)
  if (!previous) return history
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [...history.future, history.present],
    lastKind: "other",
    lastAt: 0,
  }
}

export function redo(history: History): History {
  const next = history.future.at(-1)
  if (!next) return history
  return {
    past: [...history.past, history.present].slice(-MAX_STEPS),
    present: next,
    future: history.future.slice(0, -1),
    lastKind: "other",
    lastAt: 0,
  }
}

import * as React from "react"

import {
  createHistory,
  type EditKind,
  type History,
  record,
  redo,
  type Snapshot,
  undo,
} from "@/lib/editor-history"

export function useEditorHistory() {
  const histories = React.useRef(new Map<string, History>())

  return React.useMemo(() => {
    function current(id: string, content: string) {
      const known = histories.current.get(id) ?? createHistory(content)
      if (known.present.value === content) return known
      return record(
        known,
        { value: content, selectionStart: content.length, selectionEnd: content.length },
        "other",
        Date.now(),
      )
    }

    return {
      edit(id: string, before: string, next: Snapshot, kind: EditKind) {
        histories.current.set(id, record(current(id, before), next, kind, Date.now()))
      },

      moveCaret(id: string, next: Snapshot) {
        const known = histories.current.get(id) ?? createHistory(next.value)
        if (known.present.value === next.value) {
          histories.current.set(id, record(known, next, "other", Date.now()))
        }
      },

      step(id: string, content: string, direction: "undo" | "redo"): Snapshot | null {
        const known = current(id, content)
        const next = direction === "undo" ? undo(known) : redo(known)
        histories.current.set(id, next)
        return next === known ? null : next.present
      },
    }
  }, [])
}

import { toast } from "@sniptide/ui/components/toast"

import { runAction } from "@/lib/feedback"

const UNDO_DURATION = 8000

export function showUndo({
  message,
  undo,
  onUndone,
  labels,
}: {
  message: string
  undo: () => Promise<unknown>
  onUndone?: () => void
  labels: { undo: string; error: string }
}) {
  return toast.success(message, {
    duration: UNDO_DURATION,
    action: {
      label: labels.undo,
      run: async () => {
        const result = await runAction(undo, { error: labels.error })
        if (result.ok) onUndone?.()
      },
    },
  })
}

export function withUndo<T>(
  action: () => Promise<T>,
  options: Parameters<typeof showUndo>[0] & { error: string },
) {
  const { error, ...undo } = options
  return runAction(action, { error }).then((result) => {
    if (result.ok) showUndo(undo)
    return result
  })
}

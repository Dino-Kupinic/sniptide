"use client"

import { Button } from "@sniptide/ui/components/button"
import { Checkbox } from "@sniptide/ui/components/checkbox"
import { TableCell, TableHead } from "@sniptide/ui/components/table"
import { XIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import * as React from "react"

export interface RowSelection {
  keys: string[]
  count: number
  all: boolean
  has: (key: string) => boolean

  toggle: (key: string, checked: boolean, range?: boolean) => void
  toggleAll: (checked: boolean) => void
  clear: () => void
}

export function useRowSelection(keys: string[]): RowSelection {
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(() => new Set())
  const anchor = React.useRef<string | null>(null)
  const visible = keys.filter((key) => selected.has(key))
  const clear = React.useCallback(() => {
    setSelected(new Set())
    anchor.current = null
  }, [])

  const signature = keys.join("\u0000")
  const [shown, setShown] = React.useState(signature)
  if (shown !== signature) {
    setShown(signature)
    const next = new Set(keys.filter((key) => selected.has(key)))
    if (next.size !== selected.size) setSelected(next)
  }

  return {
    keys: visible,
    count: visible.length,
    all: keys.length > 0 && visible.length === keys.length,
    has: (key) => selected.has(key),
    toggle(key, checked, range = false) {
      const from = range && anchor.current ? keys.indexOf(anchor.current) : -1
      const to = keys.indexOf(key)
      const span =
        from === -1 || to === -1 ? [key] : keys.slice(Math.min(from, to), Math.max(from, to) + 1)
      setSelected((current) => {
        const next = new Set(current)
        for (const item of span) {
          if (checked) next.add(item)
          else next.delete(item)
        }
        return next
      })
      anchor.current = key
    },
    toggleAll(checked) {
      setSelected(checked ? new Set(keys) : new Set())
      anchor.current = null
    },
    clear,
  }
}

function useShiftRef() {
  const shift = React.useRef(false)
  const record = (event: React.PointerEvent | React.KeyboardEvent) => {
    shift.current = event.shiftKey
  }
  return {
    shift,
    onPointerDown: record,
    onKeyDown: record,
    onMouseDown: (event: React.MouseEvent) => {
      if (event.shiftKey) event.preventDefault()
    },
  }
}

export function SelectAllHead({ selection }: { selection: RowSelection }) {
  const t = useTranslations("Workspace")
  return (
    <TableHead className="w-12 pr-0">
      <Checkbox
        aria-label={t("select_all_on_page")}
        checked={selection.all}
        indeterminate={selection.count > 0 && !selection.all}
        onCheckedChange={(checked) => selection.toggleAll(checked)}
        className="relative z-10"
      />
    </TableHead>
  )
}

export function SelectCell({
  selection,
  rowKey,
  name,
}: {
  selection: RowSelection
  rowKey: string
  name: string
}) {
  const t = useTranslations("Workspace")
  const { shift, ...handlers } = useShiftRef()
  return (
    <TableCell className="w-12 pr-0">
      <Checkbox
        aria-label={t("select_named", { name })}
        checked={selection.has(rowKey)}
        onCheckedChange={(checked) => selection.toggle(rowKey, checked, shift.current)}
        className="relative z-10"
        {...handlers}
      />
    </TableCell>
  )
}

export function SelectionBar({
  selection,
  children,
}: {
  selection: RowSelection
  children: React.ReactNode
}) {
  const t = useTranslations("Workspace")
  const { count, clear } = selection

  React.useEffect(() => {
    if (count === 0) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return

      const target = event.target instanceof Element ? event.target : null
      if (target?.closest("[role=dialog],[role=alertdialog],[role=menu],input,textarea")) return
      clear()
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [count, clear])

  if (count === 0) return null
  return (
    <div className="pointer-events-none sticky bottom-6 z-20 hidden lg:flex">
      <div
        role="toolbar"
        aria-label={t("selection_actions")}
        className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border bg-popover p-1.5 pl-4 text-popover-foreground shadow-(--float-shadow) animate-in fade-in slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
      >
        <span aria-live="polite" className="pr-2 text-[13px] font-medium tabular-nums">
          {t("selected_count", { count })}
        </span>
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        {children}
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-border" />
        <Button variant="ghost" size="icon-sm" aria-label={t("clear_selection")} onClick={clear}>
          <XIcon />
        </Button>
      </div>
    </div>
  )
}

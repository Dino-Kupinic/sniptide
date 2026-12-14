"use client"

import { Kbd } from "@sniptide/ui/components/kbd"
import { cn } from "@sniptide/ui/lib/utils"
import { useTranslations } from "next-intl"
import * as React from "react"

import { detectMac, formatShortcut, shortcut, type ShortcutId } from "@/lib/shortcuts"

function subscribe() {
  return () => {}
}

function useIsMac() {
  return React.useSyncExternalStore(
    subscribe,
    () => {
      const platform = (navigator as Navigator & { userAgentData?: { platform?: string } })
        .userAgentData?.platform
      return detectMac(platform || navigator.platform)
    },
    () => false,
  )
}

export function ShortcutKeys({ id, className }: { id: ShortcutId; className?: string }) {
  const mac = useIsMac()
  return formatShortcut(shortcut(id), mac).map((label, index) => (
    <Kbd key={index} className={cn("[@media(hover:none)]:hidden", className)}>
      {label}
    </Kbd>
  ))
}

export function useShortcutLabel(id: ShortcutId) {
  const mac = useIsMac()
  const t = useTranslations("Workspace")
  const item = shortcut(id)
  const labels = formatShortcut(item, mac)
  return item.sequence
    ? t("then_keys", { first: labels[0] ?? "", second: labels[1] ?? "" })
    : labels.join("")
}

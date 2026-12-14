"use client"

import { useLocale } from "next-intl"
import { useSyncExternalStore } from "react"

import { formatDateTime } from "@/lib/format"

const subscribe = () => () => {}

export function LocalDateTime({ value }: { value: number }) {
  const locale = useLocale()
  const dateTime = new Date(value).toISOString()
  const label = useSyncExternalStore(
    subscribe,
    () =>
      formatDateTime(value, locale, {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        timeZoneName: "short",
      }),

    () => `${dateTime.slice(0, 16).replace("T", " ")} UTC`,
  )

  return <time dateTime={dateTime}>{label}</time>
}

"use client"

import { toast } from "@sniptide/ui/components/toast"
import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import { cn } from "@sniptide/ui/lib/utils"
import { CheckIcon, ChevronDownIcon, LanguagesIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { useRouter } from "next/navigation"
import { useEffect, useId, useRef, useState, useTransition } from "react"

import { type Locale, localeNames, locales } from "@/lib/i18n/config"

// Saves the chosen language in a cookie through /api/locale and re-renders the page in it.
function useLocaleChange() {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState(false)

  function change(next: string, onError?: () => void) {
    setError(false)
    startTransition(async () => {
      try {
        const response = await fetch("/api/locale", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(next),
        })
        if (!response.ok) throw new Error("Language change failed")
        router.refresh()
      } catch {
        setError(true)
        onError?.()
      }
    })
  }

  return { pending, error, change }
}

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const locale = useLocale()
  const t = useTranslations("Core")
  const { pending, error, change } = useLocaleChange()

  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-3 text-sm">
        <span className={compact ? "sr-only" : undefined}>{t("language")}</span>
        <span className="relative min-w-0">
          <select
            value={locale}
            disabled={pending}
            onChange={(event) => change(event.target.value)}
            className={cn(
              "h-9 min-w-0 appearance-none rounded-lg border border-input bg-background py-1 pr-9 pl-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50",
              compact ? "w-26 sm:w-auto" : "min-w-32",
            )}
          >
            {locales.map((value) => (
              <option key={value} value={value} lang={value}>
                {localeNames[value]}
              </option>
            ))}
          </select>
          <ChevronDownIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
        </span>
      </label>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {t("languageError")}
        </p>
      ) : null}
    </div>
  )
}

// A ghost button with the globe icon and the current language that opens the list in a menu.
// Compact hides the language name on phones and keeps it in the accessible name. Implemented
// without a floating-UI portal so public pages stay free of menu runtime chunks.
export function LanguageMenu({
  className,
  side = "top",
  compact = false,
  size = "sm",
}: {
  className?: string
  side?: "top" | "bottom"
  compact?: boolean
  size?: "sm" | "default"
}) {
  const locale = useLocale()
  const t = useTranslations("Core")
  const { pending, change } = useLocaleChange()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <div ref={rootRef} className={cn("relative inline-flex", className)}>
      <button
        ref={triggerRef}
        type="button"
        disabled={pending}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${t("language")}: ${localeNames[locale as Locale]}`}
        onClick={() => setOpen((current) => !current)}
        className={cn(buttonVariants({ variant: "ghost", size }), "text-muted-foreground")}
      >
        <LanguagesIcon />
        <span className={compact ? "max-sm:hidden" : undefined}>
          {localeNames[locale as Locale]}
        </span>
        <ChevronDownIcon className={compact ? "max-sm:hidden" : undefined} />
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          className={cn(
            "absolute right-0 z-50 min-w-36 rounded-lg bg-popover p-1 text-popover-foreground shadow-(--float-shadow) ring-1 ring-border",
            side === "top" ? "bottom-full mb-1" : "top-full mt-1",
          )}
        >
          {locales.map((value) => {
            const checked = value === locale
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                lang={value}
                onClick={() => {
                  setOpen(false)
                  if (value !== locale) change(value, () => toast.error(t("languageError")))
                }}
                className="relative flex w-full cursor-default items-center gap-2 rounded-md py-1.5 pr-8 pl-2 text-left text-sm outline-none select-none hover:bg-muted focus-visible:bg-muted"
              >
                <span>{localeNames[value]}</span>
                {checked ? (
                  <span className="pointer-events-none absolute right-2 flex items-center justify-center">
                    <CheckIcon className="size-4" />
                  </span>
                ) : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

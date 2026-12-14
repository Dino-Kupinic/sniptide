"use client"

import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxItem,
  ComboboxList,
  ComboboxSearch,
  ComboboxTrigger,
} from "@sniptide/ui/components/combobox"
import { useTranslations } from "next-intl"
import type * as React from "react"

import { LanguageIcon } from "@/components/paste/language-icon"
import { getLanguage, type Language, matchesLanguage, pickerGroups } from "@/lib/pastes/languages"

export function LanguagePicker({
  value,
  onValueChange,
  className,
  children,
  side,
  open,
  onOpenChange,
  "aria-label": ariaLabel,
}: {
  value: string
  onValueChange: (id: string) => void

  className?: string
  children: React.ReactNode
  side?: "top" | "bottom"

  open?: boolean
  onOpenChange?: (open: boolean) => void
  "aria-label": string
}) {
  const t = useTranslations("Core")
  return (
    <Combobox
      items={pickerGroups}
      value={getLanguage(value)}
      onValueChange={(language: Language | null) => {
        if (language) onValueChange(language.id)
      }}
      itemToStringLabel={(language: Language) => language.name}
      filter={(language: Language, query) => matchesLanguage(language, query)}
      autoHighlight
      open={open}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      <ComboboxTrigger aria-label={ariaLabel} className={className}>
        {children}
      </ComboboxTrigger>
      <ComboboxContent side={side} aria-label={t("language")}>
        <ComboboxSearch placeholder={t("searchLanguages")} aria-label={t("searchLanguages")} />
        <ComboboxEmpty>{t("noLanguagesFound")}</ComboboxEmpty>
        <ComboboxList>
          {(group: (typeof pickerGroups)[number]) => (
            <ComboboxGroup key={group.id} items={group.items}>
              <ComboboxCollection>
                {(language: Language) => (
                  <ComboboxItem key={language.id} value={language}>
                    <LanguageIcon language={language.id} />
                    <span className="min-w-0 flex-1 truncate">{language.name}</span>
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}

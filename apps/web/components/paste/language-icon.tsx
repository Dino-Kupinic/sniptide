import { cn } from "@sniptide/ui/lib/utils"

import { getLanguage } from "@/lib/pastes/languages"

import { LanguageIconImage } from "./language-icon-image"

export function LanguageIcon({ language, className }: { language: string; className?: string }) {
  const { icon, iconLight } = getLanguage(language)
  return <LanguageIconImage icon={icon} iconLight={iconLight} className={className} />
}

export function LanguageLabel({ language, className }: { language: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LanguageIcon language={language} />
      {getLanguage(language).name}
    </span>
  )
}

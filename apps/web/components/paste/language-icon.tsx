import { cn } from "@sniptide/ui/lib/utils"

import { getLanguage } from "@/lib/pastes/languages"

import { LanguageIconImage } from "./language-icon-image"

// The language's logo, served from public/languages so a list only downloads the logos it shows
// (and a scrolled menu only the ones in view). A logo drawn for dark backgrounds has a light
// variant, and the theme class picks one.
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

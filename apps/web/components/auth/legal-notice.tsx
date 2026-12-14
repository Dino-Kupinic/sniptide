import { ArrowUpRightIcon } from "lucide-react"
import { getTranslations } from "next-intl/server"
import type * as React from "react"

import { getConfig } from "@/lib/config"

import { inlineLinkClass } from "./fields"

export async function LegalNotice({ action }: { action: "signUp" | "continue" }) {
  const { termsUrl, privacyUrl } = getConfig().legal
  if (!termsUrl && !privacyUrl) return null
  const t = await getTranslations("Auth.legal")
  const link = (href: string | undefined) => {
    function LegalLink(children: React.ReactNode) {
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className={inlineLinkClass}>
          {children}
          <ArrowUpRightIcon aria-hidden="true" className="ml-0.5 inline size-3 align-[-1px]" />
        </a>
      )
    }
    return LegalLink
  }
  const key = termsUrl && privacyUrl ? "both" : termsUrl ? "terms" : "privacy"

  return (
    <p className="text-xs text-muted-foreground">
      {t.rich(key, { action, terms: link(termsUrl), privacy: link(privacyUrl) })}
    </p>
  )
}

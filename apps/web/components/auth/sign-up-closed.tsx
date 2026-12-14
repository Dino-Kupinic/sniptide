import { useTranslations } from "next-intl"
import Link from "next/link"

import { inlineLinkClass, SwitchPrompt } from "./fields"

export function SignUpClosed() {
  const t = useTranslations("Auth")
  return (
    <SwitchPrompt>
      {t.rich("existingAccountPrompt", {
        link: (children) => (
          <Link href="/sign-in" className={inlineLinkClass}>
            {children}
          </Link>
        ),
      })}
    </SwitchPrompt>
  )
}

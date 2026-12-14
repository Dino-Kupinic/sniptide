import { Logo } from "@sniptide/ui/components/logo"
import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import { cn } from "@sniptide/ui/lib/utils"
import { PlusIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import type * as React from "react"

import { LanguageMenu } from "@/components/language-switcher"
import { getAppOrigin } from "@/lib/site"

// Header for pages visitors see without signing in (the public share page). Plain <a> tags, not
// <Link>: this page can be served on a different domain than the app (see getAppOrigin).
export function PublicHeader({
  signedIn,
  languageMenu = true,
  actions,
  className,
}: {
  signedIn: boolean
  // The paste page offers the language below the code card instead.
  languageMenu?: boolean
  // Ahead of Create a paste, such as Edit for the owner of the paste on screen.
  actions?: React.ReactNode
  className?: string
}) {
  const t = useTranslations("Auth")
  const appOrigin = getAppOrigin()

  return (
    <header
      className={cn(
        "flex h-16 items-center justify-between border-b-0 bg-sidebar px-4 lg:border-b lg:border-border lg:px-10",
        className,
      )}
    >
      <a
        href={signedIn ? `${appOrigin}/dashboard` : "/"}
        className="outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      >
        <Logo className="max-sm:[&>span]:hidden" />
      </a>
      <nav aria-label={t("navigation")} className="flex items-center gap-2">
        {languageMenu ? (
          <LanguageMenu side="bottom" size="default" compact className="max-sm:w-8 max-sm:px-0" />
        ) : null}
        {actions}
        <a
          href={`${appOrigin}/new`}
          aria-label={t("createPaste")}
          className={cn(buttonVariants({ variant: "outline" }), "max-sm:w-8 max-sm:px-0")}
        >
          <PlusIcon />
          <span className="max-sm:hidden">{t("createPaste")}</span>
        </a>
        <a
          href={`${appOrigin}${signedIn ? "/dashboard" : "/sign-in"}`}
          className={buttonVariants({ variant: "inverted" })}
        >
          {t(signedIn ? "dashboard" : "signIn")}
        </a>
      </nav>
    </header>
  )
}

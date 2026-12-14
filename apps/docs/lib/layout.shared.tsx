import { Logo } from "@sniptide/ui/components/logo"
import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"

import { localePath } from "./i18n"
import { gitHubUrl } from "./site"

export function baseOptions(lang: string): BaseLayoutProps {
  return {
    nav: { title: <Logo />, url: localePath(lang, "/") },
    githubUrl: gitHubUrl,
    themeSwitch: { enabled: false },
  }
}

import { HomeIcon, type LucideIcon, MailIcon, UsersIcon } from "lucide-react"

export const SECTIONS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/", label: "Overview", icon: HomeIcon },
  { href: "/accounts", label: "Accounts", icon: UsersIcon },
  { href: "/emails", label: "Emails", icon: MailIcon },
]

export function activeSection(pathname: string) {
  return SECTIONS.filter(({ href }) =>
    href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`),
  ).at(-1)?.href
}

"use client"

import { buttonVariants } from "@sniptide/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@sniptide/ui/components/dropdown-menu"
import { PlusIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"

import { UserAvatar } from "@/components/people/user-avatar"
import type { ViewerSummary } from "@/lib/viewer"

import { AccountMenuItems } from "./account-menu"
import { MobileBackLink } from "./back-crumb"
import { backToLibrary } from "./nav-config"
import { NotificationsSheet } from "./notifications-menu"
import { useHeaderSlotRefs } from "./page-header"

export function MobileTopBar({ viewer }: { viewer: ViewerSummary }) {
  const t = useTranslations("Workspace")
  const pathname = usePathname()

  const settingsSection = useSearchParams().has("tab") && pathname === "/settings"
  const back = backToLibrary(pathname) && !settingsSection
  const { setLeading } = useHeaderSlotRefs()
  return (
    <header className="sticky top-0 z-30 box-content flex h-[52px] shrink-0 items-center gap-1 bar-translucent pt-[env(safe-area-inset-top)] pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] lg:hidden">
      {back ? (
        <MobileBackLink fallback={{ href: "/library", label: t("library") }} className="-ms-2" />
      ) : (
        <div ref={setLeading} className="contents" />
      )}
      <span className="flex-1" />
      <NotificationsSheet />
      <Link
        href="/new"
        aria-label={t("new_paste")}
        data-tour="new-paste-mobile"
        className={buttonVariants({
          variant: "ghost",
          size: "icon-lg",
          className: "size-10 text-link [&_svg:not([class*='size-'])]:size-6",
        })}
      >
        <PlusIcon strokeWidth={2} />
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("account")}
          data-tour="account-mobile"
          className="ms-1 flex size-10 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <UserAvatar
            person={{ id: viewer.id, image: viewer.image }}
            className="size-8 rounded-md"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <AccountMenuItems
            name={viewer.name}
            email={viewer.email}
            username={viewer.username}
            inlineLanguage
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}

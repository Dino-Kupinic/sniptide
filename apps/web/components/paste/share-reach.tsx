"use client"

import { cn } from "@sniptide/ui/lib/utils"
import { CodeIcon, EyeIcon, FileCodeIcon, LinkIcon, UsersIcon } from "lucide-react"
import { useTranslations } from "next-intl"

import type { Visibility } from "@/lib/pastes/types"

const visibilityReach: Record<Visibility, string> = {
  private: "reachPrivate",
  unlisted: "reachUnlisted",
  public: "reachPublic",
}

export function ShareReach({
  slug,
  visibility,
  invited,
  embeddable,
  views,
  className,
}: {
  slug: string
  visibility: Visibility
  invited: number
  embeddable: boolean
  views?: { total: number; unique: number }
  className?: string
}) {
  const t = useTranslations("Paste")
  const branches = [
    { icon: LinkIcon, text: t(visibilityReach[visibility]), on: true },
    { icon: UsersIcon, text: t("reachPeople", { count: invited }), on: invited > 0 },
    { icon: CodeIcon, text: t(embeddable ? "reachEmbedOn" : "reachEmbedOff"), on: embeddable },
  ]
  return (
    <figure className={cn("flex flex-col gap-3 px-4 py-3 lg:px-6", className)}>
      <figcaption className="text-sm font-medium">{t("reachTitle")}</figcaption>
      <div className="flex flex-col">
        <span className="flex h-7 w-fit items-center gap-1.5 rounded-md bg-muted px-2 font-mono text-xs">
          <FileCodeIcon aria-hidden="true" className="size-3.5 text-link" />
          {slug}
        </span>
        <ul className="ms-[13px] flex flex-col">
          {branches.map((branch) => (
            <li
              key={branch.text}
              className={cn(
                "relative flex items-center gap-2 py-1.5 ps-5 text-[13px]",

                "before:absolute before:top-0 before:start-0 before:h-full before:border-s before:border-border last:before:h-1/2",
                "after:absolute after:top-1/2 after:start-0 after:w-3.5 after:border-t after:border-border",
                !branch.on && "text-muted-foreground",
              )}
            >
              <branch.icon
                aria-hidden="true"
                className={cn("size-4 shrink-0", branch.on ? "text-link" : "text-muted-foreground")}
              />
              {branch.text}
            </li>
          ))}
        </ul>
      </div>
      {views ? (
        <p className="flex items-center gap-2 border-t border-border pt-3 text-[13px] text-muted-foreground tabular-nums">
          <EyeIcon aria-hidden="true" className="size-4 shrink-0" />
          {t("reachViews", { views: views.total, unique: views.unique })}
        </p>
      ) : null}
    </figure>
  )
}

"use client"

import { Button } from "@sniptide/ui/components/button"
import { CheckIcon, PlusIcon, Settings2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import Link from "next/link"
import * as React from "react"

import { ImportGistButton } from "@/components/lists/import-gist"
import { useSidebarState, useViewer } from "@/components/shell/app-shell"
import { MobileHeaderLeading } from "@/components/shell/page-header"
import { dayPart } from "@/components/shell/sidebar-state"
import type { ConnectedAgent } from "@/lib/agents"
import { track } from "@/lib/analytics"
import type { WidgetId, WidgetSizes } from "@/lib/dashboard/widgets"
import type { DashboardData } from "@/lib/pastes/dashboard"
import { firstName } from "@/lib/viewer"

import { PhoneHomeTiles } from "./phone-home"
import {
  AddWidgetMenu,
  type DashboardTemplates,
  TemplateMenu,
  useDashboardLayout,
  WidgetBoard,
} from "./widget-board"
import { type DashboardSource, useDashboardData } from "./widgets"

function Greeting({ firstName }: { firstName: string }) {
  const t = useTranslations("Workspace")
  const { timeZone } = useSidebarState()
  const [part, setPart] = React.useState(() => (timeZone ? dayPart(new Date(), timeZone) : null))

  React.useLayoutEffect(() => {
    setPart(dayPart(new Date()))
  }, [])

  return (
    <h1
      suppressHydrationWarning
      className="font-heading text-[34px] leading-[41px] font-bold tracking-[-0.02em] lg:text-4xl lg:leading-10"
    >
      {t(
        part === "morning"
          ? "good_morning"
          : part === "afternoon"
            ? "good_afternoon"
            : part === "evening"
              ? "good_evening"
              : "hello_named",
        { name: firstName },
      )}
    </h1>
  )
}

export function Dashboard({
  data,
  layout,
  sizes,
  agents,
  templates,
  firstName: name,
  origin,
  appOrigin,
}: {
  data: DashboardData | Promise<DashboardData>
  layout: WidgetId[]
  sizes?: WidgetSizes
  agents: ConnectedAgent[]
  templates: DashboardTemplates
  firstName: string

  origin: string
  appOrigin: string
}) {
  const dashboard = useDashboardLayout(layout, sizes, { templates: templates !== null })
  const [editing, setEditing] = React.useState(false)

  const onLoad = React.useRef({ agents: agents.length, widgets: layout.join(",") })
  React.useEffect(() => {
    track("dashboard_viewed", {
      agents_connected: onLoad.current.agents,
      widgets: onLoad.current.widgets,
    })
  }, [])

  return (
    <div className="flex flex-col gap-5 p-4 lg:gap-6 lg:p-7">
      <DashboardHeader
        firstName={name}
        attention={
          <React.Suspense fallback={null}>
            <AttentionLine data={data} />
          </React.Suspense>
        }
        editing={editing}
        onEditing={setEditing}
        editActions={
          <>
            <AddWidgetMenu dashboard={dashboard} />
            <TemplateMenu dashboard={dashboard} />
          </>
        }
      />

      {editing ? null : <PhoneHomeTiles />}

      <WidgetBoard
        dashboard={dashboard}
        editing={editing}
        data={data}
        agents={agents}
        templates={templates}
        origin={origin}
        appOrigin={appOrigin}
      />
    </div>
  )
}

function DashboardHeader({
  firstName,
  attention,
  editing = false,
  onEditing,
  editActions,
}: {
  firstName: string
  attention?: React.ReactNode
  editing?: boolean
  onEditing?: (editing: boolean) => void
  editActions?: React.ReactNode
}) {
  const t = useTranslations("Workspace")
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Greeting firstName={firstName} />
        {attention}
      </div>
      {editing ? (
        <div className="flex flex-wrap items-center gap-2">
          {editActions}
          <Button size="lg" className="max-lg:h-10" onClick={() => onEditing?.(false)}>
            <CheckIcon />
            {t("done")}
          </Button>
        </div>
      ) : (
        <div className="hidden items-center gap-2 lg:flex">
          <MobileHeaderLeading>
            <button
              type="button"
              onClick={() => onEditing?.(true)}
              data-tour="customize-mobile"
              className="-ms-2 flex h-10 items-center rounded-lg px-2 text-[17px] leading-[22px] text-link outline-none focus-visible:ring-2 focus-visible:ring-ring/40 lg:hidden"
            >
              {t("customize")}
            </button>
          </MobileHeaderLeading>
          <Button
            variant="outline"
            size="lg"
            data-tour="customize"
            onClick={() => onEditing?.(true)}
          >
            <Settings2Icon />
            {t("customize")}
          </Button>
          <ImportGistButton />
          <Button size="lg" render={<Link href="/new" />} nativeButton={false}>
            <PlusIcon />
            {t("new_paste")}
          </Button>
        </div>
      )}
    </div>
  )
}

export function DashboardLoading() {
  const viewer = useViewer()
  return (
    <div className="flex flex-col gap-5 p-4 lg:gap-6 lg:p-7">
      <DashboardHeader firstName={firstName(viewer.name)} />
      <PhoneHomeTiles />
    </div>
  )
}

function AttentionLine({ data: source }: { data: DashboardSource }) {
  const data = useDashboardData(source)
  const t = useTranslations("Workspace")
  const { expiringSoon: expiring, expired } = data
  if (expiring === 0 && expired === 0) return null
  return (
    <p className="hidden text-sm text-muted-foreground lg:block">
      {expiring > 0 && expired > 0
        ? t("attention_expiring_and_expired", { expiring, expired })
        : expiring > 0
          ? t("attention_expiring", { count: expiring })
          : t("attention_expired", { count: expired })}{" "}
      <Link
        href="/pastes?sort=expires"
        className="font-medium text-link outline-none hover:underline focus-visible:underline"
      >
        {t("review")}
      </Link>
    </p>
  )
}

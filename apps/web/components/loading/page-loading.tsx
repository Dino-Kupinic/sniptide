"use client"

import { Skeleton } from "@sniptide/ui/components/skeleton"
import { Spinner } from "@sniptide/ui/components/spinner"
import { cn } from "@sniptide/ui/lib/utils"
import { useTranslations } from "next-intl"
import { useParams } from "next/navigation"

import { GroupedCanvas, groupedPanelClass } from "@/components/lists/grouped-list"
import { LoadingScreen } from "@/components/loading/status"
import { PageHeader } from "@/components/page-header"
import { PageTopBar } from "@/components/shell/page-header"
import { useSettledShellData } from "@/components/shell/shell-data"
import { TruncatedText } from "@/components/truncated-text"

// Centered spinner delayed by `.loading-feedback` so fast navigations finish without a flash.
function CenteredSpinner() {
  return (
    <div className="loading-feedback flex flex-1 items-center justify-center p-6">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  )
}

// A paste before it arrives. The sidebar's lists already name the pastes opened most, so the
// title of one of those shows in the top bar at once.
export function PasteLoading() {
  const { slug } = useParams<{ slug: string }>()
  const shell = useSettledShellData()
  const known = shell
    ? [...shell.sidebar.recent, ...shell.sidebar.starred].find((paste) => paste.slug === slug)
    : undefined
  return (
    <>
      <PageTopBar
        title={known ? <TruncatedText className="max-w-80">{known.title}</TruncatedText> : null}
      />
      <LoadingScreen>
        <CenteredSpinner />
      </LoadingScreen>
    </>
  )
}

// The editor before the paste or the account's defaults arrive.
export function EditorLoading({ editing = false }: { editing?: boolean }) {
  const t = useTranslations("Paste")
  return (
    <>
      <PageTopBar title={t(editing ? "editPaste" : "newPaste")} />
      <LoadingScreen>
        <CenteredSpinner />
      </LoadingScreen>
    </>
  )
}

function AnalyticsPanel({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-lg border border-border",
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center border-b border-border px-4">
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="flex flex-col gap-4 p-4">
        {[70, 52, 38].map((width) => (
          <Skeleton key={width} className="h-3.5" style={{ width: `${width}%` }} />
        ))}
      </div>
    </div>
  )
}

// Analytics before its report arrives: the title, then the figures, the chart and the panels at
// the sizes they take.
export function AnalyticsLoading() {
  const t = useTranslations("Core")
  return (
    <div className="flex flex-col gap-5 p-4 lg:gap-6 lg:p-7">
      <PageHeader
        title={t("analytics")}
        actions={
          <div aria-hidden="true" className="flex w-full flex-col gap-2 lg:flex-row">
            <Skeleton className="h-10 rounded-lg lg:h-9 lg:w-28" />
            <Skeleton className="h-10 rounded-lg lg:h-9 lg:w-64" />
            <Skeleton className="h-9 w-28 rounded-lg max-lg:hidden" />
          </div>
        }
        className="lg:items-end [&>div:first-child]:lg:after:block [&>div:first-child]:lg:after:h-5 [&>div:first-child]:lg:after:content-['']"
        phoneTitleOnly
      />
      <PhoneAnalyticsLoading />
      <div
        aria-hidden="true"
        className="grid grid-cols-2 overflow-hidden rounded-lg border border-border max-lg:hidden lg:grid-cols-4"
      >
        {["w-12", "w-24", "w-20", "w-24"].map((width, index) => (
          <div key={index} className="flex h-[92px] flex-col gap-3 px-4 pt-[18px]">
            <Skeleton className={cn("h-3.5", width)} />
            <Skeleton className="h-6 w-10" />
          </div>
        ))}
      </div>
      <div
        aria-hidden="true"
        className="flex h-[366px] flex-col gap-4 rounded-lg border border-border px-5 pt-5 pb-3.5 max-lg:hidden"
      >
        <Skeleton className="h-4 w-16" />
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="mt-2 flex-1" />
      </div>
      <div
        aria-hidden="true"
        className="grid gap-5 max-lg:hidden lg:grid-cols-[705fr_393fr] lg:gap-6"
      >
        <AnalyticsPanel className="h-[207px]" />
        <AnalyticsPanel className="h-[207px]" />
      </div>
      <div aria-hidden="true" className="grid gap-5 max-lg:hidden lg:grid-cols-3 lg:gap-6">
        <AnalyticsPanel className="h-[321px]" />
        <AnalyticsPanel className="h-[321px]" />
        <AnalyticsPanel className="h-[321px]" />
      </div>
    </div>
  )
}

// The phone's analytics: the range switch, the views card with its chart and the totals.
function PhoneAnalyticsLoading() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-7 lg:hidden">
      <GroupedCanvas />
      <Skeleton className="-mt-2 h-[34px] rounded-lg" />
      <div className={cn(groupedPanelClass, "gap-3 p-4")}>
        <Skeleton className="h-3.5 w-12" />
        <div className="flex h-[41px] items-center">
          <Skeleton className="h-7 w-16" />
        </div>
        <Skeleton className="h-28" />
      </div>
      <div className={groupedPanelClass}>
        {["w-32", "w-28", "w-36"].map((width) => (
          <div
            key={width}
            className="flex h-[50px] items-center justify-between pr-4 pl-4 not-last:border-b not-last:border-border"
          >
            <Skeleton className={cn("h-4", width)} />
            <Skeleton className="h-4 w-6" />
          </div>
        ))}
      </div>
    </div>
  )
}

// A screen with no placeholder of its own: the shell stays, and the screen appears when ready.
export function BlankLoading() {
  return null
}

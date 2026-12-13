"use client"

import { Button } from "@sniptide/ui/components/button"
import { Skeleton } from "@sniptide/ui/components/skeleton"
import { SuccessCheck } from "@sniptide/ui/components/success-check"
import { useTranslations } from "next-intl"
import * as React from "react"

import {
  GroupedLinkRow,
  GroupedList,
  GroupedRowBody,
  groupedRowClass,
} from "@/components/lists/grouped-list"
import type { ReleaseStatus } from "@/lib/release"
import { RELEASES_URL, UPGRADE_DOCS_URL } from "@/lib/release-links"

import { SettingsSection } from "./section"

const linkClass = "text-link underline-offset-4 hover:underline focus-visible:underline"

// A build without a release shows its commit, shortened the way GitHub shows it.
function useInstalledLabel(status: ReleaseStatus) {
  const t = useTranslations("Settings.version")
  if (status.current) return { label: t("installed"), value: status.current }
  if (status.build === "development") return { label: t("build"), value: t("development") }
  return { label: t("build"), value: status.build.slice(0, 7) }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-baseline gap-3">{children}</span>
    </div>
  )
}

function DesktopVersion({ status }: { status: ReleaseStatus }) {
  const t = useTranslations("Settings.version")
  const installed = useInstalledLabel(status)
  const latest = status.latest
  return (
    <>
      <Row label={installed.label}>
        <span className="font-mono tabular-nums">{installed.value}</span>
      </Row>
      {latest ? (
        <Row label={t("latest")}>
          <a href={latest.url} target="_blank" rel="noreferrer" className={linkClass}>
            {t("releaseNotes")}
          </a>
          <span className="font-mono tabular-nums">{latest.version}</span>
        </Row>
      ) : null}
      {status.updateAvailable && latest ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3 text-sm">
          <span>{t("available", { version: latest.version })}</span>
          <Button
            variant="outline"
            size="sm"
            render={<a href={UPGRADE_DOCS_URL} target="_blank" rel="noreferrer" />}
            nativeButton={false}
          >
            {t("upgradeGuide")}
          </Button>
        </div>
      ) : latest ? (
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <SuccessCheck className="size-3.5 text-link" />
          {t("upToDate")}
        </p>
      ) : status.checked ? (
        <p className="text-[13px] text-muted-foreground">
          {t("checkFailed")}{" "}
          <a href={RELEASES_URL} target="_blank" rel="noreferrer" className={linkClass}>
            {t("allReleases")}
          </a>
        </p>
      ) : null}
    </>
  )
}

// The Version section at the end of the General tab. The latest release arrives after the page,
// so a slow or offline check never holds up Settings.
export function VersionSection({ status }: { status: Promise<ReleaseStatus> }) {
  const t = useTranslations("Settings.version")
  return (
    <SettingsSection title={t("title")} description={t("description")}>
      <React.Suspense
        fallback={
          <div className="flex flex-col gap-5">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        }
      >
        <DesktopVersionLoaded status={status} />
      </React.Suspense>
    </SettingsSection>
  )
}

function DesktopVersionLoaded({ status }: { status: Promise<ReleaseStatus> }) {
  return <DesktopVersion status={React.use(status)} />
}

function PhoneVersionLoaded({ status }: { status: Promise<ReleaseStatus> }) {
  const t = useTranslations("Settings.version")
  const resolved = React.use(status)
  const installed = useInstalledLabel(resolved)
  const latest = resolved.latest
  return (
    <GroupedList
      label={t("title")}
      footer={
        resolved.updateAvailable && latest ? (
          <>
            {t("available", { version: latest.version })}{" "}
            <a href={UPGRADE_DOCS_URL} className={linkClass}>
              {t("upgradeGuide")}
            </a>
          </>
        ) : resolved.checked && !latest ? (
          t("checkFailed")
        ) : undefined
      }
    >
      <li className="group/item">
        <div className={groupedRowClass}>
          <GroupedRowBody label={installed.label} value={installed.value} chevron={false} />
        </div>
      </li>
      {latest ? (
        <GroupedLinkRow external href={latest.url} label={t("latest")} value={latest.version} />
      ) : null}
    </GroupedList>
  )
}

// The Version group on the phone's Settings list, above Sign out.
export function PhoneVersionList({ status }: { status: Promise<ReleaseStatus> }) {
  const t = useTranslations("Settings.version")
  return (
    <React.Suspense
      fallback={
        <GroupedList label={t("title")}>
          <li className="group/item">
            <div className={groupedRowClass}>
              <GroupedRowBody
                label={t("installed")}
                value={<Skeleton className="h-4 w-16" />}
                chevron={false}
              />
            </div>
          </li>
        </GroupedList>
      }
    >
      <PhoneVersionLoaded status={status} />
    </React.Suspense>
  )
}

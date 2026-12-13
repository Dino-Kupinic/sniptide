"use client"

import { SegmentedControl } from "@sniptide/ui/components/segmented-control"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"

import { CollectionsView } from "@/components/collections/collections-view"
import { Dashboard } from "@/components/dashboard/dashboard"
import { PasteList } from "@/components/lists/paste-list"
import { SharedList } from "@/components/lists/shared-list"
import { TrashList } from "@/components/lists/trash-list"
import { FileViewer } from "@/components/paste/file-viewer"
import { InvitePeople } from "@/components/paste/invite-people"
import { PasteEditor } from "@/components/paste/paste-editor"
import { SidePanelProvider } from "@/components/paste/side-panel"
import { AppShell } from "@/components/shell/app-shell"
import { defaultSidebarState } from "@/components/shell/sidebar-state"
import { SiteHostProvider } from "@/components/site-host"
import { WIDGETS } from "@/lib/dashboard/widgets"
import {
  type Dataset,
  datasets,
  screens,
  type stressData,
  type StressScreen,
} from "@/lib/dev/ui-stress-data"
import { timeAgo } from "@/lib/format"
import type { HighlightedLines } from "@/lib/highlight/types"
import type { PageInfo, PasteListQuery } from "@/lib/pastes/list-query"

// Long titles, descriptions and file names, and an entry without artwork, for the Paste templates
// widget. One promise for the module, so the widget reads it once.
const STRESS_TEMPLATES = {
  list: Promise.resolve(
    Array.from({ length: 6 }, (_, index) => ({
      name: `stress-${index}`,
      title: "Benachrichtigungseinstellungen für sehr lange Vorlagennamen",
      description:
        "Eine Beschreibung, die länger ist als zwei Zeilen, damit die Zelle zeigt, wo sie abschneidet und wie die Dateinamen darunter stehen.",
      category: "discovery" as const,
      department: "engineering" as const,
      files: [".github/workflows/sehr-langer-workflow-name.yml", "CONTRIBUTING.md", "README.md"],
      visual: null,
      preview: null,
    })),
  ),
}

export function UiStress({
  dataset,
  screen,
  query,
  pagination,
  data,
  shared,
  previews,
}: {
  previews: Record<string, HighlightedLines>
  dataset: Dataset
  screen: StressScreen
  query: PasteListQuery
  pagination: PageInfo
  shared: Omit<React.ComponentProps<typeof SharedList>, "origin" | "host">
  data: ReturnType<typeof stressData>
}) {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const [invites, setInvites] = useState(data.invites)
  const host = "paste.platform-infrastructure.example.com"
  const origin = `https://${host}`
  const start = (pagination.page - 1) * 10
  // One promise per dataset, so the shell reads it without suspending again on every render.
  const shell = useMemo(
    () =>
      Promise.resolve({
        sidebar: {
          counts: {
            pastes: data.pastes.length,
            starred: data.pastes.filter((row) => row.starred).length,
            shared: data.rows.length,
          },
          recent: data.pastes.slice(0, 8).map((row) => ({ ...row, owned: true })),
          starred: data.pastes
            .filter((row) => row.starred)
            .slice(0, 3)
            .map((row) => ({ ...row, owned: true })),
        },
        collections: data.collections,
        trashCount: data.trash.length,
      }),
    [data],
  )
  return (
    <SiteHostProvider host={host}>
      <div className="pb-48">
        <AppShell viewer={data.viewer} initialSidebar={defaultSidebarState} data={shell}>
          {screen === "dashboard" ? (
            <Dashboard
              data={data.dashboard}
              layout={[...WIDGETS]}
              agents={data.agents}
              templates={STRESS_TEMPLATES}
              firstName={data.viewer.name.split(/[\s._-]/)[0] || "there"}
              origin={origin}
              appOrigin={origin}
            />
          ) : null}
          {screen === "pastes" ? (
            <PasteList
              title={dataset === "demo" ? "My pastes" : "Benachrichtigungseinstellungen"}
              rows={data.pastes.slice(start, start + 10)}
              origin={origin}
              mode="mine"
              collections={data.collections}
              query={query}
              pagination={pagination}
              languageOptions={["typescript", "objective-c", "text", "python"]}
              previews={previews}
            />
          ) : null}
          {screen === "shared" ? <SharedList {...shared} origin={origin} host={host} /> : null}
          {screen === "trash" ? (
            <TrashList
              rows={data.trash.slice(start, start + 10)}
              sizeLabel={dataset === "empty" ? "0 B" : dataset === "one" ? "1 B" : "12.0 MB"}
              host={host}
              query={query}
              pagination={pagination}
            />
          ) : null}
          {screen === "collections" ? (
            <CollectionsView
              collections={data.collections}
              updatedLabels={Object.fromEntries(
                data.collections.flatMap((item) =>
                  item.updatedAt === null ? [] : [[item.slug, timeAgo(item.updatedAt)]],
                ),
              )}
            />
          ) : null}
          {screen === "editor" ? (
            <PasteEditor
              initial={data.editor}
              collections={data.collections}
              draftScope={`ui-stress-${dataset}`}
              secretDetection={false}
            />
          ) : null}
          {screen === "viewer" ? (
            <div className="mx-auto w-full max-w-5xl p-4">
              <SidePanelProvider>
                <FileViewer
                  slug="ui-stress"
                  files={data.editor.files.map((file) => ({ ...file, language: "typescript" }))}
                  printable
                  panelToggle
                />
              </SidePanelProvider>
            </div>
          ) : null}
          {screen === "invites" ? (
            <div className="mx-auto w-full max-w-sm p-4">
              <InvitePeople invites={invites} onChange={setInvites} large />
            </div>
          ) : null}
        </AppShell>
      </div>
      <div
        data-stress-ready={ready}
        className="fixed bottom-2 left-1/2 z-50 flex w-[min(36rem,calc(100%-1rem))] -translate-x-1/2 flex-col gap-1 border border-border bg-background p-1 font-sans shadow-sm"
      >
        <SegmentedControl
          aria-label="Stress screen"
          value={screen}
          onValueChange={(next) => router.replace(`/dev/ui-stress/${dataset}/${next}`)}
          options={screens.map((value) => ({ value, label: value }))}
          itemClassName="px-1"
          className="flex-wrap"
        />
        <SegmentedControl
          aria-label="Stress dataset"
          value={dataset}
          onValueChange={(next) => router.replace(`/dev/ui-stress/${next}/${screen}`)}
          options={datasets.map((value) => ({
            value,
            label: {
              demo: "Demo data",
              worst: "Worst case",
              empty: "Empty",
              one: "One",
              large: "1,284 rows",
            }[value],
          }))}
          itemClassName="px-1"
          className="flex-wrap"
        />
      </div>
    </SiteHostProvider>
  )
}

import { getLocale, getTranslations } from "next-intl/server"
import { redirect } from "next/navigation"

import { Dashboard } from "@/components/dashboard/dashboard"
import { listConnectedAgents } from "@/lib/agents"
import { requireSession } from "@/lib/auth"
import { availableLayout, DEFAULT_LAYOUT } from "@/lib/dashboard/widgets"
import { shouldOnboard } from "@/lib/onboarding-server"
import { getDashboardData } from "@/lib/pastes/dashboard"
import { gallerySource, templateCatalog } from "@/lib/pastes/templates"
import { readPreferences } from "@/lib/preference-store"
import { getAppOrigin, getRequestOrigin, getSiteOrigin } from "@/lib/site"
import { firstName, viewerFromUser } from "@/lib/viewer"

export async function generateMetadata() {
  const t = await getTranslations("Core")
  return { title: `${t("dashboard")} · Sniptide` }
}

export default async function Page({ searchParams }: PageProps<"/dashboard">) {
  const [session, { origin }, locale] = await Promise.all([
    requireSession(),
    getSiteOrigin(),
    getLocale(),
  ])

  if (await shouldOnboard(session.user)) {
    const { auth, method } = await searchParams
    const marker =
      typeof auth === "string" && typeof method === "string"
        ? `?${new URLSearchParams({ auth, method })}`
        : ""
    redirect(`/welcome${marker}`)
  }
  const preferences = await readPreferences(session.user.id)
  const templatesUrl = gallerySource()
  const layout = availableLayout(preferences.dashboard ?? DEFAULT_LAYOUT, {
    templates: Boolean(templatesUrl),
  })
  const data = getDashboardData(locale, layout)
  const [agents, appOrigin] = await Promise.all([
    listConnectedAgents(session.user.id),

    getAppOrigin() || getRequestOrigin().then((request) => request.origin),
  ])

  return (
    <Dashboard
      data={data}
      layout={layout}
      sizes={preferences.dashboardSizes}
      agents={agents}

      templates={templatesUrl ? { list: templateCatalog() } : null}
      firstName={firstName(viewerFromUser(session.user).name)}
      origin={origin}
      appOrigin={appOrigin}
    />
  )
}

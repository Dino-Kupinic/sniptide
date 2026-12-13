import "@/components/loading/loading.css"
import "@/components/onboarding/tour.css"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import { LoadingProvider } from "@/components/loading/provider"
import { GuestShell } from "@/components/shell/guest-shell"
import { parseSidebarState, SIDEBAR_COOKIE } from "@/components/shell/sidebar-state"
import { SiteHostProvider } from "@/components/site-host"
import { getSession, isDemoMode } from "@/lib/auth"
import { listCollections } from "@/lib/collections/store"
import { getConfig } from "@/lib/config"
import { pickKeys, pickMessages } from "@/lib/i18n/messages"
import { shouldStartTour } from "@/lib/onboarding-server"
import { trashTotals } from "@/lib/pastes/lists"
import { sidebarData } from "@/lib/pastes/store"
import { getSiteOrigin } from "@/lib/site"
import { supportSettings } from "@/lib/support/server"
import { viewerFromUser } from "@/lib/viewer"

// Signed-in visitors get the app shell. A visitor without a session can only reach the editor at
// /new, which renders in the guest shell; the other pages sit in (private), whose layout sends them
// to sign-in. AppShell and its workspace dependencies are imported only for signed-in sessions so
// anonymous visitors on /new do not download the sidebar, drag-and-drop, or support bundles.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [session, jar, { host, origin }, locale, messages] = await Promise.all([
    getSession(),
    cookies(),
    getSiteOrigin(),
    getLocale(),
    getMessages(),
  ])
  if (!session) {
    // On a demo instance anyone without a session becomes the guest instead.
    if (isDemoMode()) redirect("/demo")
    return (
      <NextIntlClientProvider
        locale={locale}
        messages={{
          ...pickMessages(messages, ["Core", "Paste", "Auth", "ServerError"]),
          ...pickKeys(messages, { Workspace: ["skipToMain"] }),
        }}
      >
        <LoadingProvider>
          <SiteHostProvider host={host} origin={origin}>
            <GuestShell>{children}</GuestShell>
          </SiteHostProvider>
        </LoadingProvider>
      </NextIntlClientProvider>
    )
  }

  const [{ PasteExpiryClock }, { AppShell }, { ResourceLinksProvider }, { SupportProvider }, tour] =
    await Promise.all([
      import("@/components/paste/expiry-status"),
      import("@/components/shell/app-shell"),
      import("@/components/shell/resource-links"),
      import("@/components/shell/support"),
      shouldStartTour(session.user),
    ])

  // The sidebar cookie also holds each section's filter, which picks what sidebarData lists.
  const sidebar = parseSidebarState(jar.get(SIDEBAR_COOKIE)?.value)
  // Not awaited: the shell's frame goes out with the session alone, and its lists and counts
  // stream in behind it.
  const data = Promise.all([sidebarData(sidebar.views), listCollections(), trashTotals()]).then(
    ([sidebar, collections, trash]) => ({ sidebar, collections, trashCount: trash.count }),
  )

  return (
    <NextIntlClientProvider locale={locale} messages={messages}>
      <LoadingProvider>
        <SiteHostProvider host={host} origin={origin}>
          <ResourceLinksProvider links={getConfig().resourceLinks}>
            <PasteExpiryClock>
              <SupportProvider settings={supportSettings(session.user.id)}>
                <AppShell
                  demo={isDemoMode()}
                  tour={tour}
                  viewer={viewerFromUser(session.user)}
                  data={data}
                  initialSidebar={sidebar}
                >
                  {children}
                </AppShell>
              </SupportProvider>
            </PasteExpiryClock>
          </ResourceLinksProvider>
        </SiteHostProvider>
      </LoadingProvider>
    </NextIntlClientProvider>
  )
}

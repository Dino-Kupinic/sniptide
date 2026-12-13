import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { redirect } from "next/navigation"

import { PasteEditor } from "@/components/paste/paste-editor"
import { GuestShell } from "@/components/shell/guest-shell"
import { SiteHostProvider } from "@/components/site-host"
import { getSocialProviders, isDemoMode, isSignUpClosed } from "@/lib/auth"
import { pickKeys, pickMessages } from "@/lib/i18n/messages"
import { suggestedVisibility } from "@/lib/pastes/smart-defaults"
import { templateDraft } from "@/lib/pastes/templates"
import { defaultPreferences } from "@/lib/preferences"
import { getSiteOrigin } from "@/lib/site"

export async function generateMetadata() {
  const t = await getTranslations("Core")
  return { title: `${t("new")} · Sniptide` }
}

// Standalone guest /new route rewritten by proxy.ts when no session cookie is present. Keeps
// AppShell, Sidebar, drag-and-drop and workspace skeletons out of the anonymous /new bundle.
export default async function GuestNewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  if (isDemoMode()) redirect("/demo")
  const { template, title } = await searchParams
  const [templated, socialProviders, signUpClosed, { host, origin }, locale, messages] =
    await Promise.all([
      typeof template === "string" ? templateDraft(template) : null,
      getSocialProviders(),
      isSignUpClosed(),
      getSiteOrigin(),
      getLocale(),
      getMessages(),
    ])
  const files = templated?.files ?? [{ name: "untitled.txt", content: "" }]

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{
        ...pickMessages(messages, ["Core", "Paste", "Auth", "ServerError"]),
        ...pickKeys(messages, { Workspace: ["skipToMain"] }),
      }}
    >
      <SiteHostProvider host={host} origin={origin}>
        <GuestShell>
          <PasteEditor
            collections={[]}
            draftScope={[
              "guest",
              "",
              "",
              templated && typeof template === "string" ? `template:${template}` : "",
            ].join(":")}
            guest={{ socialProviders, signUpClosed }}
            claim={false}
            indentation={defaultPreferences.indentation}
            lineNumbers={defaultPreferences.lineNumbers}
            secretDetection={defaultPreferences.secretDetection}
            initial={{
              title: templated?.title ?? (typeof title === "string" ? title.slice(0, 200) : ""),
              description: templated?.description ?? "",
              files,
              visibility: suggestedVisibility(files, defaultPreferences.defaultVisibility),
              expiry: defaultPreferences.defaultExpiry,
              slug: "",
              collection: null,
              hasPassword: false,
              burnAfterRead: defaultPreferences.defaultBurnAfterRead,
            }}
          />
        </GuestShell>
      </SiteHostProvider>
    </NextIntlClientProvider>
  )
}

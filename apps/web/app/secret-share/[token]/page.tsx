import type { Metadata } from "next"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"

import { PublicHeader } from "@/components/public-header"
import { SharedSecret } from "@/components/secrets/shared-secret"
import { getSession } from "@/lib/auth"
import { pickMessages } from "@/lib/i18n/messages"

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Secrets")
  return {
    title: `${t("protected_title")} · Sniptide`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  }
}
export const dynamic = "force-dynamic"
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, session, locale, messages] = await Promise.all([
    params,
    getSession(),
    getLocale(),
    getMessages(),
  ])
  return (
    <NextIntlClientProvider locale={locale} messages={pickMessages(messages, ["Core", "Secrets"])}>
      <div className="flex min-h-svh flex-col">
        <PublicHeader signedIn={Boolean(session)} />
        <SharedSecret token={token} />
      </div>
    </NextIntlClientProvider>
  )
}

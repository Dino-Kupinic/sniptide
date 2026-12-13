import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { redirect } from "next/navigation"

import { SiteHostProvider } from "@/components/site-host"
import { getSession } from "@/lib/auth"
import { pickKeys, pickMessages } from "@/lib/i18n/messages"
import { getSiteOrigin } from "@/lib/site"

// Signed-in visitors have nothing to do on the auth screens.
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  if (await getSession()) redirect("/dashboard")

  const [{ host }, locale, messages] = await Promise.all([
    getSiteOrigin(),
    getLocale(),
    getMessages(),
  ])
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{
        ...pickMessages(messages, ["Core", "Auth", "ServerError"]),
        ...pickKeys(messages, { Paste: ["showPassword", "hidePassword"] }),
      }}
    >
      <SiteHostProvider host={host}>{children}</SiteHostProvider>
    </NextIntlClientProvider>
  )
}

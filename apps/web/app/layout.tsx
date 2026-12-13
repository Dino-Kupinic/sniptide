import type { Metadata, Viewport } from "next"
import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { Archivo, Inter } from "next/font/google"
import localFont from "next/font/local"

import "@sniptide/ui/globals.css"
import { Toaster } from "@sniptide/ui/components/toast"
import { cn } from "@sniptide/ui/lib/utils"

import { AuthMarkerCleaner } from "@/components/auth-marker-cleaner"
import { ThemeProvider } from "@/components/theme-provider"
import { getConfig } from "@/lib/config"
import { pickMessages } from "@/lib/i18n/messages"

const fontHeading = Archivo({
  subsets: ["latin"],
  weight: "700",
  variable: "--font-heading",
})

const fontSans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
})

const fontMono = localFont({
  src: "../../../packages/ui/src/fonts/PaperMono-Variable.woff2",
  weight: "100 800",
  variable: "--font-mono",
})

// Name shown when the app is added to an iOS home screen.
export const metadata: Metadata = {
  other: { "apple-mobile-web-app-title": "Sniptide" },
}

// viewport-fit=cover lets the mobile tab bar pad itself past the home indicator.
export const viewport: Viewport = {
  viewportFit: "cover",
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const [locale, messages, t] = await Promise.all([
    getLocale(),
    getMessages(),
    getTranslations("Core"),
  ])
  const analyticsEnabled = Boolean(getConfig().analytics)
  const Analytics = analyticsEnabled ? (await import("@/components/analytics")).Analytics : null
  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={cn(
        "overscroll-none antialiased font-sans",
        fontSans.variable,
        fontMono.variable,
        fontHeading.variable,
      )}
    >
      <body className="overscroll-none">
        <NextIntlClientProvider
          locale={locale}
          messages={pickMessages(messages, ["Core", "NotFound", "ServerError"])}
        >
          <ThemeProvider>{children}</ThemeProvider>
        </NextIntlClientProvider>
        <Toaster dismissLabel={t("dismiss")} />
        {Analytics ? <Analytics /> : <AuthMarkerCleaner />}
      </body>
    </html>
  )
}

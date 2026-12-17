import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { redirect } from "next/navigation"

import { WelcomeWizard } from "@/components/onboarding/welcome-wizard"
import { requireSession } from "@/lib/auth"
import { offerWelcomeOptIn, productEmailOffer } from "@/lib/broadcasts/subscription"
import { pickKeys, pickMessages } from "@/lib/i18n/messages"
import {
  isSignupSourceAnswer,
  isUseCase,
  type OnboardingStep,
  pasteDefaultsOf,
} from "@/lib/onboarding"
import { canOnboard, getOnboardingAnswers } from "@/lib/onboarding-server"
import { readPreferences } from "@/lib/preference-store"
import { getAppOrigin, getRequestOrigin, getSiteOrigin } from "@/lib/site"

const PASTE_KEYS = [
  "copy",
  "copied",
  "open",
  "couldnTCopyAllowClipboardAccess",
  "private",
  "unlisted",
  "public",
  "visibilityHelp",
  "expiresAfter",
  "expiryLong",
] as const

export async function generateMetadata() {
  const t = await getTranslations("Onboarding")
  return { title: `${t("pageTitle")} · Sniptide`, robots: { index: false } }
}

export default async function Page() {
  const session = await requireSession()
  if (!canOnboard(session.user)) redirect("/dashboard")

  const [answers, offerOptIn, preferences, site, origin, locale, messages] = await Promise.all([
    getOnboardingAnswers(session.user.id),
    offerWelcomeOptIn(session.user.id),
    readPreferences(session.user.id),
    getSiteOrigin(),

    getAppOrigin() || getRequestOrigin().then(({ origin }) => origin),
    getLocale(),
    getMessages(),
  ])
  const source =
    answers && isSignupSourceAnswer(answers.source) && answers.source !== "skipped"
      ? answers.source
      : null
  const useCase = answers && isUseCase(answers.useCase) ? answers.useCase : null
  const step: OnboardingStep = !answers ? "source" : useCase ? "defaults" : "use_case"

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{
        ...pickMessages(messages, ["Core", "Onboarding"]),
        ...pickKeys(messages, { Paste: PASTE_KEYS }),
      }}
    >
      <WelcomeWizard
        origin={origin}
        shareOrigin={site.origin}
        initialDefaults={pasteDefaultsOf(preferences)}
        initialStep={step}
        initialSource={source}
        initialUseCase={useCase}
        offerProductEmails={offerOptIn ? productEmailOffer() : null}
      />
    </NextIntlClientProvider>
  )
}

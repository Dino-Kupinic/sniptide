import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { redirect } from "next/navigation"

import { WelcomeWizard } from "@/components/onboarding/welcome-wizard"
import { requireSession } from "@/lib/auth"
import { offerWelcomeOptIn, productEmailOffer } from "@/lib/broadcasts/subscription"
import { pickMessages } from "@/lib/i18n/messages"
import { isSignupSourceAnswer, isUseCase, type OnboardingStep } from "@/lib/onboarding"
import { canOnboard, getOnboardingAnswers } from "@/lib/onboarding-server"
import { getAppOrigin, getRequestOrigin } from "@/lib/site"

export async function generateMetadata() {
  const t = await getTranslations("Onboarding")
  return { title: `${t("pageTitle")} · Sniptide`, robots: { index: false } }
}

// The welcome wizard. New accounts arrive here from the dashboard; a reload resumes at the first
// unanswered step, and older accounts go straight back to the dashboard.
export default async function Page() {
  const session = await requireSession()
  if (!canOnboard(session.user)) redirect("/dashboard")

  const [answers, offerOptIn, origin, locale, messages] = await Promise.all([
    getOnboardingAnswers(session.user.id),
    offerWelcomeOptIn(session.user.id),
    // The MCP server lives with the app, not on the share-link domain.
    getAppOrigin() || getRequestOrigin().then(({ origin }) => origin),
    getLocale(),
    getMessages(),
  ])
  const source =
    answers && isSignupSourceAnswer(answers.source) && answers.source !== "skipped"
      ? answers.source
      : null
  const useCase = answers && isUseCase(answers.useCase) ? answers.useCase : null
  const step: OnboardingStep = !answers ? "source" : useCase ? "agent" : "use_case"

  return (
    <NextIntlClientProvider
      locale={locale}
      messages={pickMessages(messages, ["Core", "Onboarding"])}
    >
      <WelcomeWizard
        origin={origin}
        initialStep={step}
        initialSource={source}
        initialUseCase={useCase}
        offerProductEmails={offerOptIn ? productEmailOffer() : null}
      />
    </NextIntlClientProvider>
  )
}

import { createTranslator } from "next-intl"

import { defaultLocale, type Locale } from "@/lib/i18n/config"
import type { NotificationKind } from "@/lib/notifications/types"
import de from "@/messages/de/email.json"
import en from "@/messages/en/email.json"
import es from "@/messages/es/email.json"
import ja from "@/messages/ja/email.json"
import zh from "@/messages/zh/email.json"

const catalogs = { en, de, es, ja, zh }

type Segment = string | { strong: string }
export type Paragraph = Segment[]

interface EmailLink {
  label: string
  href: string
}

export interface EmailContent {
  locale: Locale
  subject: string

  preview: string

  logo?: { light: string; dark: string; alt: string }

  fontsUrl?: string
  heading: string
  body: Paragraph[]
  action: EmailLink

  buttonFallback?: string

  features?: { heading: string; groups: FeatureGroup[] }

  after?: Paragraph[]

  note?: string
  footer: {
    reason: string
    links?: EmailLink[]
    sender?: string
  }
}

export interface Feature extends EmailLink {
  body: string

  icon: { light: string; dark: string }
}

export interface FeatureGroup {
  heading: string
  features: Feature[]
}

export interface Operator {
  name: string
  address?: string
}

interface Common {
  to: string

  appUrl?: string
  operator?: Operator
  locale?: Locale
}

function translator(locale: Locale) {
  return createTranslator({ locale, messages: catalogs[locale], namespace: "Email" })
}

type Translator = ReturnType<typeof translator>

const open = "\u0001"
const close = "\u0002"

function paragraph(t: Translator, key: Parameters<Translator["markup"]>[0], values = {}) {
  const marked = t.markup(key, { ...values, b: (chunks) => `${open}${chunks}${close}` })
  return marked
    .split(new RegExp(`(${open}[^${close}]*${close})`))
    .filter(Boolean)
    .map((part): Segment => (part.startsWith(open) ? { strong: part.slice(1, -1) } : part))
}

export function senderLine(operator: Operator | undefined, locale: Locale = defaultLocale) {
  if (!operator) return undefined
  const t = translator(locale)
  const address = operator.address
    ?.split(/\s*\n\s*/)
    .filter(Boolean)
    .join(", ")
  return address
    ? t("sentByAddress", { name: operator.name, address })
    : t("sentBy", { name: operator.name })
}

function shared(t: Translator, { appUrl, locale }: Common & { locale: Locale }) {
  return {
    locale,
    logo: appUrl
      ? {
          light: new URL("/email/sniptide-logo.png", appUrl).href,
          dark: new URL("/email/sniptide-logo-dark.png", appUrl).href,
          alt: t("logoAlt"),
        }
      : undefined,
    fontsUrl: appUrl ? new URL("/email/fonts/", appUrl).href : undefined,
    buttonFallback: t("buttonFallback"),
  }
}

function accountFooter(t: Translator, { to, operator, locale }: Common & { locale: Locale }) {
  return { reason: t("accountReason", { email: to }), sender: senderLine(operator, locale) }
}

export function verifyEmail(input: Common & { url: string }): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const common = { ...input, locale }
  return {
    ...shared(t, common),
    subject: t("verify.subject"),
    preview: t("verify.preview"),
    heading: t("verify.heading"),
    body: [paragraph(t, "verify.body", { email: input.to }), [t("verify.next")]],
    action: { label: t("verify.action"), href: input.url },
    note: t("verify.note"),
    footer: accountFooter(t, common),
  }
}

export function approveEmailChange(
  input: Common & { newEmail: string; url: string },
): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const common = { ...input, locale }
  return {
    ...shared(t, common),
    subject: t("change.subject"),
    preview: t("change.preview", { newEmail: input.newEmail }),
    heading: t("change.heading"),
    body: [paragraph(t, "change.body", { email: input.to, newEmail: input.newEmail })],
    action: { label: t("change.action"), href: input.url },
    after: [[t("change.after")]],
    note: t("change.note"),
    footer: accountFooter(t, common),
  }
}

export function resetPassword(input: Common & { url: string }): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const common = { ...input, locale }
  return {
    ...shared(t, common),
    subject: t("reset.subject"),
    preview: t("reset.preview"),
    heading: t("reset.heading"),
    body: [[t("reset.body")]],
    action: { label: t("reset.action"), href: input.url },
    after: [[t("reset.after")]],
    note: t("reset.note"),
    footer: accountFooter(t, common),
  }
}

export function notificationEmail(
  input: Common & {
    kind: NotificationKind
    sharedBurn?: boolean
    url: string
    settingsUrl: string
    unsubscribeUrl: string
  },
): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const kind = input.sharedBurn ? "sharedBurn" : input.kind
  const subject = t(`notification.${kind}.subject`)
  return {
    ...shared(t, { ...input, locale }),
    subject,
    preview: t(`notification.${kind}.preview`),
    heading: subject,
    body: [[t(`notification.${kind}.body`)], [t("notification.privacy")]],
    action: { label: t(`notification.${kind}.action`), href: input.url },
    footer: {
      reason: t("notification.reason", {
        email: input.to,
        event: t(`notification.${kind}.event`),
      }),
      links: [
        { label: t("notification.settings"), href: input.settingsUrl },
        { label: t("notification.unsubscribe"), href: input.unsubscribeUrl },
      ],
      sender: senderLine(input.operator, locale),
    },
  }
}

const WELCOME_FEATURES = {
  share: {
    share: "core-concepts/sharing",
    burn: "core-concepts/burn-after-read",
    encrypt: "core-concepts/encrypted-pastes",
  },
  organize: {
    collections: "core-concepts/collections",
    revisions: "core-concepts/revisions",
    gists: "getting-started/import-gist",
  },
  build: { mcp: "mcp", cli: "cli", api: "sdks" },
  insights: {
    secrets: "core-concepts/secrets",
    analytics: "core-concepts/analytics",
    extensions: "vscode-extension",
  },
} as const

type FeatureGroupName = keyof typeof WELCOME_FEATURES

function featureGroup(
  t: Translator,
  group: FeatureGroupName,
  appUrl: string,
  docsUrl: string,
): FeatureGroup {
  const app = (path: string) => new URL(path, appUrl).href
  const docs = (path: string) => new URL(path, docsUrl.replace(/\/?$/, "/")).href
  return {
    heading: t(`welcome.features.${group}.heading` as Parameters<Translator>[0]),
    features: Object.entries(WELCOME_FEATURES[group]).map(([name, page]) => {
      const key = `welcome.features.${group}.${name}`
      return {
        label: t(`${key}.label` as Parameters<Translator>[0]),
        body: t(`${key}.body` as Parameters<Translator>[0]),
        href: docs(page),
        icon: {
          light: app(`/email/icons/${name}.png`),
          dark: app(`/email/icons/${name}-dark.png`),
        },
      }
    }),
  }
}

export function welcomeEmail(input: Common & { appUrl: string; docsUrl: string }): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const common = { ...input, locale }
  const app = (path: string) => new URL(path, input.appUrl).href
  const groups = (Object.keys(WELCOME_FEATURES) as FeatureGroupName[]).map((group) =>
    featureGroup(t, group, input.appUrl, input.docsUrl),
  )
  return {
    ...shared(t, common),
    buttonFallback: undefined,
    subject: t("welcome.subject"),
    preview: t("welcome.preview"),
    heading: t("welcome.heading"),
    body: [paragraph(t, "welcome.body", { email: input.to }), [t("welcome.next")]],
    action: { label: t("welcome.action"), href: app("/new") },
    features: { heading: t("welcome.features.heading"), groups },
    footer: {
      reason: t("welcome.reason", { email: input.to }),
      sender: senderLine(input.operator, locale),
    },
  }
}

export type WinbackMessage =
  | { step: "views"; pastes: number; views: number }
  | { step: "question" }
  | { step: "dormant"; variant: "default"; pastes: number; views: number }
  | { step: "dormant"; variant: "expiring"; expiresAt: Date }
  | { step: "dormant"; variant: "empty" }

const WINBACK_FEATURES = {
  views: "share",
  question: "organize",
  dormant: "build",
} as const satisfies Record<WinbackMessage["step"], FeatureGroupName>

export function winbackEmail(
  input: Common & {
    message: WinbackMessage
    appUrl: string
    docsUrl: string
    settingsUrl: string
    unsubscribeUrl: string

    replies: boolean
  },
): EmailContent {
  const locale = input.locale ?? defaultLocale
  const t = translator(locale)
  const app = (path: string) => new URL(path, input.appUrl).href
  const { message } = input
  const reply = input.replies ? [[t("winback.reply")]] : []
  const content = (() => {
    switch (message.step) {
      case "views": {
        const values = { pastes: message.pastes, views: message.views }
        return {
          subject: t("winback.views.subject", values),
          preview: t("winback.views.preview"),
          body: [paragraph(t, "winback.views.body", values), ...reply],
          action: { label: t("winback.views.action"), href: app("/analytics") },
        }
      }
      case "question":
        return {
          subject: t("winback.question.subject"),
          preview: t("winback.question.preview"),
          body: [[t("winback.question.body")], [t("winback.question.next")]],
          action: { label: t("winback.question.action"), href: app("/new") },
        }
      case "dormant": {
        if (message.variant === "expiring") {
          const date = new Intl.DateTimeFormat(locale, {
            dateStyle: "long",
            timeZone: "UTC",
          }).format(message.expiresAt)
          return {
            subject: t("winback.expiring.subject", { date }),
            preview: t("winback.expiring.preview"),
            body: [
              paragraph(t, "winback.expiring.body", { date }),
              [t("winback.expiring.next")],
              ...reply,
            ],
            action: { label: t("winback.expiring.action"), href: app("/pastes") },
          }
        }
        if (message.variant === "empty")
          return {
            subject: t("winback.empty.subject"),
            preview: t("winback.empty.preview"),
            body: [[t("winback.empty.body")], ...reply],
            action: { label: t("winback.empty.action"), href: app("/new") },
          }
        const values = { pastes: message.pastes, views: message.views }
        return {
          subject: t("winback.dormant.subject", values),
          preview: t("winback.dormant.preview"),
          body: [paragraph(t, "winback.dormant.body", values), ...reply],
          action: { label: t("winback.dormant.action"), href: app("/pastes") },
        }
      }
    }
  })()

  const group = featureGroup(t, WINBACK_FEATURES[message.step], input.appUrl, input.docsUrl)
  return {
    ...shared(t, { ...input, locale }),
    buttonFallback: undefined,
    ...content,
    heading: content.subject,
    features: { heading: group.heading, groups: [{ ...group, heading: "" }] },
    footer: {
      reason: t("winback.reason", { email: input.to }),
      links: [
        { label: t("winback.settings"), href: input.settingsUrl },
        { label: t("winback.unsubscribe"), href: input.unsubscribeUrl },
      ],
      sender: senderLine(input.operator, locale),
    },
  }
}

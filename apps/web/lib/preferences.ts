// Per-user settings from the Settings page, stored as JSON in user.preferences. This file is
// imported by client components, so it stays free of zod; parsing and validation live in
// ./preferences-schema.ts, which only runs on the server.

import type { WidgetId, WidgetSizes } from "@/lib/dashboard/widgets"
import type { Locale } from "@/lib/i18n/config"
import type { NotificationKind } from "@/lib/notifications/types"
import type { Expiry, Visibility } from "@/lib/pastes/types"

export type NotificationChannel = "inApp" | "email"
export type NotificationPreferences = Record<NotificationKind, Record<NotificationChannel, boolean>>

// Every notification email is on by default, and each one can be turned off in Settings or from
// the link in the email.
const defaultNotificationPreferences: NotificationPreferences = {
  shared: { inApp: true, email: true },
  burned: { inApp: true, email: true },
  expiring: { inApp: true, email: true },
  views: { inApp: true, email: true },
}

// Saved preferences from before notification emails were on by default stored `email: false` for
// every kind the person never touched. Preferences saved with this version hold real choices.
export const EMAIL_DEFAULTS_VERSION = 2

export interface Preferences {
  notifications: NotificationPreferences
  // The win-back emails (lib/winback): up to three reminders after an account goes quiet.
  reminders: boolean
  // EMAIL_DEFAULTS_VERSION once these preferences were saved with email on by default.
  emailDefaults?: typeof EMAIL_DEFAULTS_VERSION
  indentation: "2" | "4" | "tab"
  lineNumbers: boolean
  secretDetection: boolean
  defaultVisibility: Visibility
  defaultExpiry: Expiry
  defaultBurnAfterRead: boolean
  // The language for emails sent without a request, such as notifications. Saved when the person
  // picks a language or turns on a notification email; unset until then, which means English.
  locale?: Locale
  // The dashboard's widgets in order. Unset until the person arranges it, which means the default
  // template; an empty list is a dashboard they cleared on purpose.
  dashboard?: WidgetId[]
  // Per-widget widths; missing entries use the widget's original size.
  dashboardSizes?: WidgetSizes
}

export const defaultPreferences: Preferences = {
  notifications: defaultNotificationPreferences,
  reminders: true,
  emailDefaults: EMAIL_DEFAULTS_VERSION,
  indentation: "2",
  lineNumbers: true,
  secretDetection: true,
  defaultVisibility: "unlisted",
  defaultExpiry: "1w",
  defaultBurnAfterRead: false,
}

export function indentUnit(indentation: Preferences["indentation"]) {
  return indentation === "tab" ? "\t" : " ".repeat(Number(indentation))
}

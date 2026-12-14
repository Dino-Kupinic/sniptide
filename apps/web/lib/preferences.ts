import type { WidgetId, WidgetSizes } from "@/lib/dashboard/widgets"
import type { Locale } from "@/lib/i18n/config"
import type { NotificationKind } from "@/lib/notifications/types"
import type { Expiry, Visibility } from "@/lib/pastes/types"

export type NotificationChannel = "inApp" | "email"
export type NotificationPreferences = Record<NotificationKind, Record<NotificationChannel, boolean>>

const defaultNotificationPreferences: NotificationPreferences = {
  shared: { inApp: true, email: true },
  burned: { inApp: true, email: true },
  expiring: { inApp: true, email: true },
  views: { inApp: true, email: true },
}

export const EMAIL_DEFAULTS_VERSION = 2

export interface Preferences {
  notifications: NotificationPreferences

  reminders: boolean

  emailDefaults?: typeof EMAIL_DEFAULTS_VERSION
  indentation: "2" | "4" | "tab"
  lineNumbers: boolean
  secretDetection: boolean
  defaultVisibility: Visibility
  defaultExpiry: Expiry
  defaultBurnAfterRead: boolean

  locale?: Locale

  dashboard?: WidgetId[]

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

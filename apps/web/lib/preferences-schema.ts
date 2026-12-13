import "server-only"

import { z } from "zod"

import { cleanLayout, cleanWidgetSizes } from "@/lib/dashboard/widgets"
import { locales } from "@/lib/i18n/config"
import type { NotificationKind } from "@/lib/notifications/types"
import { EXPIRIES, VISIBILITIES } from "@/lib/pastes/types"

import { defaultPreferences, EMAIL_DEFAULTS_VERSION, type Preferences } from "./preferences"

const channels = z
  .object({ inApp: z.boolean().catch(true), email: z.boolean().catch(true) })
  .catch({ inApp: true, email: true })
const notificationPreferencesSchema = z
  .object({
    shared: channels,
    burned: channels,
    expiring: channels,
    views: channels,
  })
  .catch(defaultPreferences.notifications)

// Forgiving parse: unknown or missing keys fall back to the defaults.
export const preferencesSchema = z.object({
  notifications: notificationPreferencesSchema,
  reminders: z.boolean().catch(defaultPreferences.reminders),
  emailDefaults: z.literal(EMAIL_DEFAULTS_VERSION).optional().catch(undefined),
  indentation: z.enum(["2", "4", "tab"]).catch(defaultPreferences.indentation),
  lineNumbers: z.boolean().catch(defaultPreferences.lineNumbers),
  secretDetection: z.boolean().catch(defaultPreferences.secretDetection),
  defaultVisibility: z.enum(VISIBILITIES).catch(defaultPreferences.defaultVisibility),
  defaultExpiry: z.enum(EXPIRIES).catch(defaultPreferences.defaultExpiry),
  defaultBurnAfterRead: z.boolean().catch(defaultPreferences.defaultBurnAfterRead),
  locale: z.enum(locales).optional().catch(undefined),
  dashboard: z.array(z.unknown()).transform(cleanLayout).optional().catch(undefined),
  dashboardSizes: z
    .record(z.string(), z.unknown())
    .transform(cleanWidgetSizes)
    .optional()
    .catch(undefined),
}) satisfies z.ZodType<Preferences>

// Preferences saved before notification emails were on by default hold `email: false` for kinds
// the person never chose, so those read as the new default. A saved `email: true` stays. The
// result carries the current version, so the next save records the person's real choices.
function withEmailDefaults(preferences: Preferences): Preferences {
  if (preferences.emailDefaults === EMAIL_DEFAULTS_VERSION) return preferences
  const notifications = Object.fromEntries(
    Object.entries(preferences.notifications).map(([kind, channels]) => [
      kind,
      {
        ...channels,
        email: channels.email || defaultPreferences.notifications[kind as NotificationKind].email,
      },
    ]),
  ) as Preferences["notifications"]
  return { ...preferences, notifications, emailDefaults: EMAIL_DEFAULTS_VERSION }
}

export function parsePreferences(json: string | null | undefined): Preferences {
  if (!json) return defaultPreferences
  try {
    return withEmailDefaults(preferencesSchema.parse(JSON.parse(json)))
  } catch {
    return defaultPreferences
  }
}

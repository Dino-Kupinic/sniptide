import type { AbstractIntlMessages } from "next-intl"

import type { Locale } from "./config"

const cache = new Map<Locale, AbstractIntlMessages>()

export async function loadMessages(locale: Locale): Promise<AbstractIntlMessages> {
  const cached = cache.get(locale)
  if (cached) return cached
  const catalogs = await Promise.all([
    import(`../../messages/${locale}/core.json`),
    import(`../../messages/${locale}/workspace.json`),
    import(`../../messages/${locale}/paste.json`),
    import(`../../messages/${locale}/settings.json`),
    import(`../../messages/${locale}/auth.json`),
    import(`../../messages/${locale}/not-found.json`),
    import(`../../messages/${locale}/errors.json`),
    import(`../../messages/${locale}/legal.json`),
    import(`../../messages/${locale}/oauth.json`),
    import(`../../messages/${locale}/onboarding.json`),
  ])
  const merged = Object.assign({}, ...catalogs.map((catalog) => catalog.default))
  cache.set(locale, merged)
  return merged
}

// Selects top-level namespaces (or specific keys within a namespace) so client pages only
// serialize the translations their client components actually read.
export function pickMessages(
  messages: AbstractIntlMessages,
  namespaces: readonly string[],
): AbstractIntlMessages {
  const picked: AbstractIntlMessages = {}
  for (const name of namespaces) {
    const value = messages[name]
    if (value !== undefined) picked[name] = value
  }
  return picked
}

export function pickKeys(
  messages: AbstractIntlMessages,
  selection: Record<string, readonly string[]>,
): AbstractIntlMessages {
  const picked: AbstractIntlMessages = {}
  for (const [namespace, keys] of Object.entries(selection)) {
    const group = messages[namespace]
    if (!group || typeof group !== "object") continue
    const subset: AbstractIntlMessages = {}
    for (const key of keys) {
      const value = (group as AbstractIntlMessages)[key]
      if (value !== undefined) subset[key] = value
    }
    picked[namespace] = subset
  }
  return picked
}

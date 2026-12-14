import { defineI18n } from "fumadocs-core/i18n"

export const i18n = defineI18n({
  defaultLanguage: "en",
  languages: ["en", "de", "es", "ja", "zh"],
  hideLocale: "default-locale",
  parser: "dot",
})

export type Locale = (typeof i18n.languages)[number]

export function isLocale(value: string | undefined): value is Locale {
  return (i18n.languages as string[]).includes(value ?? "")
}

export function localePath(lang: string, path: string) {
  if (lang === i18n.defaultLanguage || !path.startsWith("/")) return path
  if (isLocale(path.split("/")[1])) return path
  return `/${lang}${path === "/" ? "" : path}`
}

export function stripLocale(pathname: string) {
  const first = pathname.split("/")[1]
  if (!isLocale(first)) return pathname
  return pathname.slice(first.length + 1) || "/"
}

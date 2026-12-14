import { languageData } from "./language-data"

export interface LanguageData {
  id: string
  name: string

  grammar?: string
  extensions: string[]
  filenames?: string[]

  icon: string
  iconLight?: boolean
}

export type Language = LanguageData

export const languages: Language[] = languageData

export const popularLanguageIds = [
  "typescript",
  "javascript",
  "python",
  "shell",
  "sql",
  "json",
  "yaml",
  "go",
  "rust",
  "java",
]

const byId = new Map(languages.map((language) => [language.id, language]))
const plainText = byId.get("text") as Language
const byFilename = new Map(
  languages.flatMap((language) =>
    (language.filenames ?? []).map((name) => [name.toLowerCase(), language] as const),
  ),
)
const byExtension = new Map(
  languages.flatMap((language) => language.extensions.map((ext) => [ext, language] as const)),
)

export const pickerGroups: { id: "popular" | "all"; items: Language[] }[] = [
  {
    id: "popular",
    items: [...popularLanguageIds.map((id) => byId.get(id) as Language), plainText],
  },
  {
    id: "all",
    items: languages.filter(
      (language) => language !== plainText && !popularLanguageIds.includes(language.id),
    ),
  },
]

export function getLanguage(id: string): Language {
  return byId.get(id) ?? plainText
}

export function detectLanguage(filename: string): Language {
  const name = filename.trim()
  const exact = byFilename.get(name.toLowerCase())
  if (exact) return exact

  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() : name.toLowerCase()
  return (extension && byExtension.get(extension)) || plainText
}

const wholeNames = new Set(["docker", "nginx", "make"])

export function renameForLanguage(filename: string, language: Language): string {
  const name = filename.trim()
  if (detectLanguage(name).id === language.id) return name
  const [wholeName] = language.filenames ?? []
  if (wholeName && (wholeNames.has(language.id) || !language.extensions.length)) return wholeName

  const known = byFilename.has(name.toLowerCase())
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name || "untitled"
  const base = known ? "untitled" : stem
  return `${base}.${language.extensions[0]}`
}

export function matchesLanguage(language: Language, query: string): boolean {
  const q = query.trim().toLowerCase().replace(/^\./, "")
  if (!q) return true
  return (
    language.name.toLowerCase().includes(q) ||
    language.id.includes(q) ||
    language.extensions.includes(q)
  )
}

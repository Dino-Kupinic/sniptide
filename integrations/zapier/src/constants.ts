import type { OutputFields } from "zapier-platform-core"

export const BASE_URL = "https://app.sniptide.com"

export const LANGUAGE_EXTENSIONS = {
  typescript: "ts",
  javascript: "js",
  python: "py",
  shell: "sh",
  sql: "sql",
  json: "json",
  yaml: "yml",
  markdown: "md",
  go: "go",
  rust: "rs",
  java: "java",
  text: "txt",
} as const

export type SupportedLanguage = keyof typeof LANGUAGE_EXTENSIONS

export const LANGUAGE_CHOICES: Record<SupportedLanguage, string> = {
  typescript: "TypeScript",
  javascript: "JavaScript",
  python: "Python",
  shell: "Shell",
  sql: "SQL",
  json: "JSON",
  yaml: "YAML",
  markdown: "Markdown",
  go: "Go",
  rust: "Rust",
  java: "Java",
  text: "Plain Text",
}

export const VISIBILITY_CHOICES = {
  private: "Private",
  unlisted: "Unlisted",
  public: "Public",
} as const

export const EXPIRY_CHOICES = {
  never: "Never",
  "1h": "1 hour",
  "1d": "1 day",
  "1w": "1 week",
  "1m": "1 month",
  "1y": "1 year",
} as const

export type PasteFile = {
  name: string
  language: string
  content: string
  lines?: number
}

export type PasteSummary = {
  id: string
  slug: string
  url: string
  title: string
  description: string | null
  visibility: string
  collection: string | null
  tags: string[]
  languages: string[]
  bytes: number
  createdAt: string
  updatedAt: string
  expiresAt: string | null
}

export type PasteResponse = {
  id: string
  slug: string
  url: string
  title: string
  description: string | null
  visibility: string
  collection: string | null
  tags: string[]
  source?: string | null
  createdAt: string
  updatedAt: string
  expiresAt: string | null
  files: PasteFile[]
}

export type FlattenedPaste = PasteResponse & {
  content: string
  language: string
  expiryWarning?: string
}

export type CollectionItem = {
  slug: string
  name: string
  pasteCount: number
}

export type CollectionOutput = CollectionItem & {
  id: string
}

export interface MeResponse {
  user: {
    id: string
    name: string
    username: string | null
  }
  scopes: string[]
}

export interface SniptideErrorBody {
  ok?: boolean
  error?: string
  code?: string
  message?: string
  resolution?: string
}

export function getExtensionForLanguage(language?: string): string {
  if (!language) {
    return "txt"
  }
  const normalized = language.trim().toLowerCase()
  if (normalized in LANGUAGE_EXTENSIONS) {
    return LANGUAGE_EXTENSIONS[normalized as SupportedLanguage]
  }
  return "txt"
}

export function buildFileName(fileName?: string, language?: string): string {
  const trimmed = fileName?.trim()
  if (trimmed) {
    return trimmed
  }
  return `snippet.${getExtensionForLanguage(language)}`
}

export function parseTags(raw?: string): string[] {
  if (!raw) {
    return []
  }
  return raw
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
}

export function flattenPaste(paste: PasteResponse): FlattenedPaste {
  const firstFile = paste.files[0]
  return {
    ...paste,
    content: firstFile?.content ?? "",
    language: firstFile?.language ?? "text",
  }
}

export function toCollectionOutput(item: CollectionItem): CollectionOutput {
  return {
    id: item.slug,
    slug: item.slug,
    name: item.name,
    pasteCount: item.pasteCount,
  }
}

export const PASTE_SUMMARY_SAMPLE: PasteSummary = {
  id: "5f0c6a52-8a1e-4c55-9a3f-1f7d0f7c2b11",
  slug: "k7Qe2x",
  url: "https://sniptide.com/k7Qe2x",
  title: "Button",
  description: "Reusable button and hook",
  visibility: "private",
  collection: "ui",
  tags: ["react", "component"],
  languages: ["typescript"],
  bytes: 81,
  createdAt: "2026-10-13T08:02:11.000Z",
  updatedAt: "2026-10-13T08:02:11.000Z",
  expiresAt: null,
}

export const PASTE_SUMMARY_OUTPUT_FIELDS: OutputFields = [
  { key: "id", label: "Paste ID", type: "string" },
  { key: "slug", label: "Slug", type: "string" },
  { key: "url", label: "Share URL", type: "string" },
  { key: "title", label: "Title", type: "string" },
  { key: "description", label: "Description", type: "string" },
  { key: "visibility", label: "Visibility", type: "string" },
  { key: "collection", label: "Collection Slug", type: "string" },
  { key: "tags", label: "Tags", list: true, type: "string" },
  { key: "languages", label: "Languages", list: true, type: "string" },
  { key: "bytes", label: "Size (Bytes)", type: "integer" },
  { key: "createdAt", label: "Created At", type: "datetime" },
  { key: "updatedAt", label: "Updated At", type: "datetime" },
  { key: "expiresAt", label: "Expires At", type: "datetime" },
]

export const PASTE_FULL_SAMPLE: FlattenedPaste = {
  id: "5f0c6a52-8a1e-4c55-9a3f-1f7d0f7c2b11",
  slug: "k7Qe2x",
  url: "https://sniptide.com/k7Qe2x",
  title: "Button",
  description: "Reusable button and hook",
  visibility: "unlisted",
  collection: "ui",
  tags: ["react"],
  createdAt: "2026-10-13T08:02:11.000Z",
  updatedAt: "2026-10-13T08:02:11.000Z",
  expiresAt: "2026-10-20T08:02:11.000Z",
  content: "export const Button = () => <button>Go</button>\n",
  language: "typescript",
  files: [
    {
      name: "button.tsx",
      language: "typescript",
      content: "export const Button = () => <button>Go</button>\n",
    },
  ],
}

export const PASTE_FULL_OUTPUT_FIELDS: OutputFields = [
  { key: "id", label: "Paste ID", type: "string" },
  { key: "slug", label: "Slug", type: "string" },
  { key: "url", label: "Share URL", type: "string" },
  { key: "title", label: "Title", type: "string" },
  { key: "description", label: "Description", type: "string" },
  { key: "visibility", label: "Visibility", type: "string" },
  { key: "collection", label: "Collection Slug", type: "string" },
  { key: "tags", label: "Tags", list: true, type: "string" },
  { key: "createdAt", label: "Created At", type: "datetime" },
  { key: "updatedAt", label: "Updated At", type: "datetime" },
  { key: "expiresAt", label: "Expires At", type: "datetime" },
  { key: "content", label: "Content", type: "string" },
  { key: "language", label: "Language", type: "string" },
  { key: "files[]name", label: "File Name", type: "string" },
  { key: "files[]language", label: "File Language", type: "string" },
  { key: "files[]content", label: "File Content", type: "string" },
]

export const COLLECTION_SAMPLE: CollectionOutput = {
  id: "auth-recipes",
  slug: "auth-recipes",
  name: "Auth recipes",
  pasteCount: 0,
}

export const COLLECTION_OUTPUT_FIELDS: OutputFields = [
  { key: "id", label: "Collection ID", type: "string" },
  { key: "slug", label: "Slug", type: "string" },
  { key: "name", label: "Name", type: "string" },
  { key: "pasteCount", label: "Paste Count", type: "integer" },
]

import type { CaptureInput, Visibility } from "@sniptide/sdk"

export const MAX_TITLE = 120

export interface EditorSelection {
  text: string

  fileName: string

  languageId: string

  lines: { start: number; end: number } | null
}

const EXTENSIONS: Record<string, string> = {
  bat: "bat",
  c: "c",
  clojure: "clj",
  cpp: "cpp",
  csharp: "cs",
  css: "css",
  dart: "dart",
  diff: "diff",
  dockerfile: "dockerfile",
  elixir: "ex",
  fsharp: "fs",
  go: "go",
  graphql: "graphql",
  haskell: "hs",
  html: "html",
  ini: "ini",
  java: "java",
  javascript: "js",
  javascriptreact: "jsx",
  json: "json",
  jsonc: "jsonc",
  kotlin: "kt",
  less: "less",
  lua: "lua",
  makefile: "mk",
  markdown: "md",
  mdx: "mdx",
  "objective-c": "m",
  perl: "pl",
  php: "php",
  powershell: "ps1",
  prisma: "prisma",
  python: "py",
  r: "r",
  ruby: "rb",
  rust: "rs",
  scala: "scala",
  scss: "scss",
  shellscript: "sh",
  sql: "sql",
  svelte: "svelte",
  swift: "swift",
  terraform: "tf",
  toml: "toml",
  typescript: "ts",
  typescriptreact: "tsx",
  vue: "vue",
  xml: "xml",
  yaml: "yaml",
  zig: "zig",
}

export function fileNameFor(selection: Pick<EditorSelection, "fileName" | "languageId">) {
  if (selection.fileName) return selection.fileName
  const extension = EXTENSIONS[selection.languageId] ?? "txt"
  return extension === "dockerfile" ? "Dockerfile" : `snippet.${extension}`
}

export function titleFor(selection: EditorSelection) {
  const name = fileNameFor(selection)
  const { lines } = selection
  const range = !lines
    ? ""
    : lines.start === lines.end
      ? `:${lines.start}`
      : `:${lines.start}-${lines.end}`

  const room = MAX_TITLE - range.length
  return `${name.length > room ? `…${name.slice(name.length - room + 1)}` : name}${range}`
}

export function captureFromSelection(
  selection: EditorSelection,
  options: { visibility: Visibility; title?: string; collection?: string | null },
): CaptureInput {
  return {
    title: options.title?.trim() || titleFor(selection),
    visibility: options.visibility,
    ...(options.collection ? { collection: options.collection } : {}),
    files: [
      {
        name: fileNameFor(selection),
        content: selection.text,

        ...(selection.lines && selection.fileName ? { lines: selection.lines } : {}),
      },
    ],
  }
}

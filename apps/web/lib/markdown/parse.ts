import type { Element, ElementContent, Root } from "hast"
import rehypeSanitize, { defaultSchema } from "rehype-sanitize"
import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { unified } from "unified"
import { visit } from "unist-util-visit"
import { grammarLoaders } from "@/lib/highlight/grammar-loaders"
import { grammarFor } from "@/lib/highlight/grammars"
import { loadGrammar, tokenize } from "@/lib/highlight/shiki"
import type { HighlightedLines } from "@/lib/highlight/types"
import { detectLanguage, getLanguage } from "@/lib/pastes/languages"

const maxFenceBlocks = 200
const maxFenceBytes = 50_000
const maxFenceLines = 1000

const markdownSanitizeSchema: Parameters<typeof rehypeSanitize>[0] = {
  ...defaultSchema,
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto"],
    src: ["http", "https"],
  },
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code ?? []), ["className", /^language-[a-z0-9_+-]+$/i]],
    ul: [...(defaultSchema.attributes?.ul ?? []), ["className", "contains-task-list"]],
    li: [...(defaultSchema.attributes?.li ?? []), ["className", "task-list-item"]],
    input: [["type", "checkbox"], "checked", "disabled"],
  },
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeSanitize, markdownSanitizeSchema)

export function isMarkdownLanguage(language: string): boolean {
  return language === "markdown"
}

export function markdownCodeKey(language: string, code: string): string {
  return `${language}\0${code}`
}

export function grammarForFence(language: string | undefined): string | undefined {
  const raw = language?.trim().toLowerCase()
  if (!raw || raw === "text" || raw === "plaintext" || raw === "txt") return undefined
  if (raw in grammarLoaders) return raw

  const byId = getLanguage(raw)
  if (byId.id !== "text") {
    const candidate = byId.grammar ?? byId.id
    if (candidate in grammarLoaders) return candidate
  }

  const byExt = detectLanguage(`file.${raw}`)
  if (byExt.id !== "text") {
    const candidate = grammarFor({ name: `file.${raw}`, language: byExt.id })
    if (candidate && candidate in grammarLoaders) return candidate
  }

  return undefined
}

export function parseMarkdown(content: string): Root {
  const tree = processor.parse(content)
  return processor.runSync(tree) as Root
}

function elementText(node: ElementContent | Element): string {
  if (node.type === "text") return node.value
  if ("children" in node) return node.children.map(elementText).join("")
  return ""
}

export function fenceLanguageFromClassName(className: unknown): string | undefined {
  const classes = Array.isArray(className)
    ? className
    : typeof className === "string"
      ? className.split(/\s+/)
      : []
  for (const item of classes) {
    if (typeof item === "string" && item.startsWith("language-")) {
      return item.slice("language-".length).trim() || undefined
    }
  }
  return undefined
}

export interface CodeFence {
  key: string
  language: string
  grammar: string
  code: string
}

export function extractCodeFences(tree: Root): CodeFence[] {
  const fences: CodeFence[] = []
  const seen = new Set<string>()

  visit(tree, "element", (node) => {
    if (node.tagName !== "pre" || fences.length >= maxFenceBlocks) return
    const codeNode = node.children.find(
      (child): child is Element => child.type === "element" && child.tagName === "code",
    )
    if (!codeNode) return

    const language = fenceLanguageFromClassName(codeNode.properties?.className)
    const grammar = grammarForFence(language)
    if (!language || !grammar) return

    const code = elementText(codeNode).replace(/\n$/, "")
    if (!code || code.length > maxFenceBytes || code.split("\n").length > maxFenceLines) return

    const key = markdownCodeKey(language, code)
    if (seen.has(key)) return
    seen.add(key)
    fences.push({ key, language, grammar, code })
  })

  return fences
}

export async function highlightMarkdownTree(tree: Root): Promise<Record<string, HighlightedLines>> {
  const fences = extractCodeFences(tree)
  if (!fences.length) return {}

  const entries = await Promise.all(
    fences.map(async ({ key, grammar, code }) => {
      try {
        const core = await loadGrammar(grammar)
        return [key, tokenize(core, code, grammar)] as const
      } catch {
        return null
      }
    }),
  )

  const result: Record<string, HighlightedLines> = {}
  for (const entry of entries) {
    if (entry) result[entry[0]] = entry[1]
  }
  return result
}

export async function highlightMarkdown(
  content: string,
): Promise<Record<string, HighlightedLines>> {
  return highlightMarkdownTree(parseMarkdown(content))
}

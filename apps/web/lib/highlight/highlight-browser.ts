import { highlightMarkdown, isMarkdownLanguage } from "@/lib/markdown/parse"
import { detectLanguage } from "@/lib/pastes/languages"

import { isLargeEditorContent } from "./editor-limits"
import { grammarFor } from "./grammars"
import { loadGrammar, tokenize } from "./shiki"
import type { HighlightedLines } from "./types"

export interface BrowserHighlightedFile {
  name: string
  language: string
  content: string
  lines?: HighlightedLines
  markdownCode?: Record<string, HighlightedLines>
}

export async function highlightInBrowser(
  files: { name: string; content: string }[],
): Promise<BrowserHighlightedFile[]> {
  return Promise.all(
    files.map(async ({ name, content }) => {
      const language = detectLanguage(name).id
      const file = { name, language, content }
      const grammar = grammarFor(file)
      if (!grammar || isLargeEditorContent(content)) return file
      try {
        const [lines, markdownCode] = await Promise.all([
          loadGrammar(grammar).then((core) => tokenize(core, content.replace(/\n$/, ""), grammar)),
          isMarkdownLanguage(language)
            ? highlightMarkdown(content).catch(() => undefined)
            : Promise.resolve(undefined),
        ])
        return {
          ...file,
          lines,
          ...(markdownCode && Object.keys(markdownCode).length > 0 ? { markdownCode } : {}),
        }
      } catch {
        return file
      }
    }),
  )
}

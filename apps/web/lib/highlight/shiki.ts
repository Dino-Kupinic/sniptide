import { createHighlighterCore, type HighlighterCore } from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"

import { grammarLoaders } from "./grammar-loaders"
import { roleOf, theme, themeName } from "./theme"
import type { HighlightedLines, HighlightedToken, HighlightRole } from "./types"

let highlighter: Promise<HighlighterCore> | undefined
const loading = new Map<string, Promise<void>>()

function getHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [theme],
    langs: [],

    engine: createJavaScriptRegexEngine(),
  })
  return highlighter
}

export async function loadGrammar(grammar: string): Promise<HighlighterCore> {
  const core = await getHighlighter()
  if (core.getLoadedLanguages().includes(grammar)) return core

  let pending = loading.get(grammar)
  if (!pending) {
    const input = grammarLoaders[grammar]
    if (!input) throw new Error(`No grammar loader for ${grammar}`)
    pending = core.loadLanguage(input).finally(() => loading.delete(grammar))
    loading.set(grammar, pending)
  }
  await pending
  return core
}

export function tokenize(core: HighlighterCore, code: string, grammar: string): HighlightedLines {
  const { tokens } = core.codeToTokens(code, { lang: grammar, theme: themeName })

  return tokens.map((line) => {
    const runs: { text: string; role: HighlightRole | undefined }[] = []
    for (const token of line) {
      const role = roleOf(token.color)
      const last = runs.at(-1)
      if (last && last.role === role) last.text += token.content
      else runs.push({ text: token.content, role })
    }
    return runs.map(({ text, role }): HighlightedToken => (role ? [text, role] : text))
  })
}

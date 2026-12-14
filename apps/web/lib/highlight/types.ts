export const highlightRoles = [
  "keyword",
  "string",
  "constant",
  "function",
  "type",
  "property",
  "comment",
  "punctuation",
  "heading",
  "link",
  "invalid",
] as const

export type HighlightRole = (typeof highlightRoles)[number]

export type HighlightedToken = string | [text: string, role: HighlightRole]

export type HighlightedLines = HighlightedToken[][]

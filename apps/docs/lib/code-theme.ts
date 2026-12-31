type Role =
  | "keyword"
  | "string"
  | "constant"
  | "function"
  | "type"
  | "property"
  | "comment"
  | "punctuation"
  | "heading"
  | "link"
  | "invalid"

const variable: Record<Role, string> = {
  keyword: "--syntax-keyword",
  string: "--syntax-string",
  constant: "--syntax-constant",
  function: "--syntax-function",
  type: "--syntax-type",
  property: "--syntax-property",
  comment: "--syntax-comment",
  punctuation: "--syntax-punctuation",
  heading: "--syntax-keyword",
  link: "--syntax-link",
  invalid: "--syntax-invalid",
}

const syntaxScopes: Record<Role, string[]> = {
  keyword: ["keyword", "preproc", "operator"],
  string: [
    "string",
    "string.escape",
    "string.regex",
    "string.special",
    "string.special.symbol",
    "text.literal",
  ],
  constant: ["constant", "constant.builtin", "boolean", "number"],
  function: ["function"],
  type: ["type", "constructor", "enum", "namespace", "attribute"],
  property: ["property", "property.json_key", "tag"],
  comment: ["comment", "comment.doc"],
  punctuation: [
    "punctuation",
    "punctuation.bracket",
    "punctuation.delimiter",
    "punctuation.list_marker",
    "punctuation.special",
  ],
  heading: ["title"],
  link: ["link_text", "link_uri"],
  invalid: ["error"],
}

const syntax = Object.fromEntries(
  (Object.keys(syntaxScopes) as Role[]).flatMap((role) =>
    syntaxScopes[role].map((scope) => [scope, { color: `var(${variable[role]})` }]),
  ),
)

export const codeTheme = {
  id: "sniptide",
  name: "sniptide",
  appearance: "light" as const,
  style: {
    background: "transparent",
    foreground: "var(--syntax-foreground)",
    text: "var(--syntax-foreground)",
    "editor.background": "transparent",
    "editor.foreground": "var(--syntax-foreground)",
    syntax,
  },
}

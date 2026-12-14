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

const scopes: Record<Role, string[]> = {
  keyword: [
    "keyword",
    "storage",
    "variable.language",
    "keyword.operator.new",
    "keyword.operator.expression",
    "keyword.operator.word",
    "keyword.operator.logical.python",
    "punctuation.definition.template-expression",
    "punctuation.section.embedded",
    "entity.name.tag",
  ],
  string: [
    "string",
    "punctuation.definition.string",
    "markup.inline.raw",
    "markup.raw",
    "markup.fenced_code",
  ],
  constant: ["constant", "support.constant"],
  function: ["entity.name.function", "support.function", "variable.function"],
  type: [
    "entity.name.type",
    "entity.name.class",
    "entity.other.inherited-class",
    "entity.other.attribute-name",
    "support.type",
    "support.class",
  ],
  property: [
    "variable.other.property",
    "variable.other.object.property",
    "meta.object-literal.key",
    "support.type.property-name",
    "entity.name.tag.yaml",
    "variable.other.normal.shell",
    "variable.other.readwrite.hcl",
  ],
  comment: ["comment", "punctuation.definition.comment"],
  punctuation: ["punctuation", "keyword.operator", "meta.brace"],
  heading: ["markup.heading", "entity.name.section", "punctuation.definition.heading"],
  link: ["markup.underline.link", "string.other.link"],
  invalid: ["invalid"],
}

const order: Role[] = [
  "punctuation",
  "keyword",
  "constant",
  "function",
  "type",
  "property",
  "string",
  "comment",
  "heading",
  "link",
  "invalid",
]

export const codeTheme = {
  name: "sniptide",
  type: "light" as const,
  fg: "var(--syntax-foreground)",
  bg: "transparent",
  settings: [
    { settings: { foreground: "var(--syntax-foreground)" } },
    ...order.map((role) => ({
      scope: scopes[role],
      settings: { foreground: `var(${variable[role]})` },
    })),
  ],
}

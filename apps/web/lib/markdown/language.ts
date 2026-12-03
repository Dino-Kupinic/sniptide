// Kept dependency-free so client viewers and editors can detect Markdown without pulling the
// unified/remark/rehype/Shiki pipeline into non-Markdown routes.
export function isMarkdownLanguage(language: string): boolean {
  return language === "markdown"
}

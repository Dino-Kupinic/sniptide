import { absoluteUrl } from "./site"

export function markdownPath(slugs: string[]) {
  return slugs.length === 0 ? "/llms.mdx" : `/llms.mdx/${slugs.join("/")}`
}

type MarkdownPage = { title: string; description?: string; url: string; body: string }

export function pageMarkdown({ title, description, url, body }: MarkdownPage) {
  const content = body
    .replace(/^(#{1,6} .*?) \[#[^\]]+\]$/gm, "$1")
    .replace(/\]\((\/[^)\s]*)\)/g, (_match, path: string) => `](${absoluteUrl(path)})`)
    .trim()
  const intro = description ? `${description}\n\n` : ""
  return `# ${title}\n\nSource: ${absoluteUrl(url)}\n\n${intro}${content}\n`
}

type IndexPage = { title: string; description?: string; slugs: string[] }
export type IndexSection = { name: string; pages: IndexPage[] }

export function llmsIndex(title: string, summary: string, sections: IndexSection[]) {
  const lines = [`# ${title}`, "", `> ${summary}`]
  for (const section of sections) {
    if (section.pages.length === 0) continue
    lines.push("", `## ${section.name}`, "")
    for (const page of section.pages) {
      const link = `[${page.title}](${absoluteUrl(markdownPath(page.slugs))})`
      lines.push(page.description ? `- ${link}: ${page.description}` : `- ${link}`)
    }
  }
  return `${lines.join("\n")}\n`
}

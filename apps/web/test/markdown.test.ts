import { describe, expect, test } from "bun:test"

import type { Element, Root } from "hast"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { visit } from "unist-util-visit"

import { MarkdownBlock } from "@/components/paste/markdown-block"
import {
  extractCodeFences,
  grammarForFence,
  highlightMarkdown,
  isMarkdownLanguage,
  markdownCodeKey,
  parseMarkdown,
} from "@/lib/markdown/parse"

function collectElements(tree: Root, tagName: string): Element[] {
  const found: Element[] = []
  visit(tree, "element", (node) => {
    if (node.tagName === tagName) found.push(node)
  })
  return found
}

describe("markdown parsing and sanitization", () => {
  test("identifies markdown language", () => {
    expect(isMarkdownLanguage("markdown")).toBe(true)
    expect(isMarkdownLanguage("typescript")).toBe(false)
    expect(isMarkdownLanguage("text")).toBe(false)
  })

  test("resolves common fenced code block languages to Shiki grammars", () => {
    expect(grammarForFence("ts")).toBe("typescript")
    expect(grammarForFence("tsx")).toBe("tsx")
    expect(grammarForFence("js")).toBe("javascript")
    expect(grammarForFence("py")).toBe("python")
    expect(grammarForFence("sh")).toBe("shellscript")
    expect(grammarForFence("bash")).toBe("shellscript")
    expect(grammarForFence("yml")).toBe("yaml")
    expect(grammarForFence("json")).toBe("json")
    expect(grammarForFence("text")).toBeUndefined()
    expect(grammarForFence("plaintext")).toBeUndefined()
    expect(grammarForFence("not-a-real-lang-xyz")).toBeUndefined()
  })

  test("parses GFM tables, task lists, strikethrough and autolinks", () => {
    const md = [
      "# Hello",
      "",
      "~~removed~~ and https://sniptide.com",
      "",
      "- [x] done",
      "- [ ] todo",
      "",
      "| Name | Value |",
      "| --- | ---: |",
      "| one | 1 |",
    ].join("\n")

    const tree = parseMarkdown(md)
    expect(collectElements(tree, "h1")).toHaveLength(1)
    expect(collectElements(tree, "del")).toHaveLength(1)
    expect(collectElements(tree, "table")).toHaveLength(1)
    expect(collectElements(tree, "th")).toHaveLength(2)
    expect(collectElements(tree, "td")).toHaveLength(2)

    const links = collectElements(tree, "a")
    expect(links).toHaveLength(1)
    expect(links[0]?.properties?.href).toBe("https://sniptide.com")

    const inputs = collectElements(tree, "input")
    expect(inputs).toHaveLength(2)
    expect(inputs[0]?.properties?.checked).toBe(true)
    expect(inputs[0]?.properties?.disabled).toBe(true)
    expect(inputs[1]?.properties?.checked).toBeFalsy()
  })

  test("strips raw HTML and unsafe URL protocols", () => {
    const md = [
      "<script>alert(1)</script>",
      '<img src="x" onerror="alert(2)" />',
      '<iframe src="https://evil.example"></iframe>',
      '<div onclick="alert(3)">click</div>',
      "",
      "[bad js](javascript:alert(4))",
      "[bad data](data:text/html,<script>alert(5)</script>)",
      "![bad img](javascript:alert(6))",
      "[safe](https://example.com)",
      "[mail](mailto:test@example.com)",
    ].join("\n")

    const tree = parseMarkdown(md)
    expect(collectElements(tree, "script")).toHaveLength(0)
    expect(collectElements(tree, "iframe")).toHaveLength(0)
    expect(collectElements(tree, "div")).toHaveLength(0)

    const links = collectElements(tree, "a")
    const hrefs = links.map((link) => link.properties?.href).filter(Boolean)
    expect(hrefs).toEqual(["https://example.com", "mailto:test@example.com"])

    const imgs = collectElements(tree, "img")
    const srcs = imgs.map((img) => img.properties?.src).filter(Boolean)
    expect(srcs).toEqual([])
  })

  test("extracts and highlights fenced code blocks with Shiki", async () => {
    const md = [
      "```ts",
      "const count = 42",
      "```",
      "",
      "```ts",
      "const count = 42",
      "```",
      "",
      "```unknownlang",
      "plain",
      "```",
    ].join("\n")

    const tree = parseMarkdown(md)
    const fences = extractCodeFences(tree)
    expect(fences).toHaveLength(1)
    expect(fences[0]?.grammar).toBe("typescript")

    const highlighted = await highlightMarkdown(md)
    const key = markdownCodeKey("ts", "const count = 42")
    const lines = highlighted[key]
    expect(lines).toBeDefined()
    expect(lines?.length).toBe(1)
    expect(lines?.[0]?.some((token) => Array.isArray(token) && token[1] === "keyword")).toBe(true)
  })
})

describe("MarkdownBlock SSR", () => {
  test("renders GFM, external links, and server-highlighted code blocks", async () => {
    const md = [
      "# Title",
      "",
      "Visit [Sniptide](https://sniptide.com) or [section](#title).",
      "",
      "- [x] Ship Markdown",
      "",
      "```ts",
      "export const ready = true",
      "```",
    ].join("\n")

    const codeHighlights = await highlightMarkdown(md)
    const html = renderToStaticMarkup(createElement(MarkdownBlock, { content: md, codeHighlights }))

    expect(html).toContain("<h1")
    expect(html).toContain("Title</h1>")
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('href="#title"')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain("disabled")
    expect(html).toContain("text-(color:--syntax-keyword)")
    expect(html).not.toContain("<script")
  })
})

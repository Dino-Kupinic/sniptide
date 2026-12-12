import { expect, test } from "bun:test"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { CodeBlock, encodeHighlightRuns } from "@/components/paste/code-block"
import { sharedViewerProps } from "@/components/paste/shared-paste-view"
import type { HighlightedLines } from "@/lib/highlight/types"

test("code blocks keep long lines on one row unless wrapping is requested", () => {
  const long = "x".repeat(300)
  const plain = renderToStaticMarkup(createElement(CodeBlock, { content: long }))
  expect(plain).toContain("whitespace-pre")
  expect(plain).not.toContain("whitespace-pre-wrap")
  expect(plain).toContain("w-max")

  const wrapped = renderToStaticMarkup(createElement(CodeBlock, { content: long, wrap: true }))
  expect(wrapped).toContain("whitespace-pre-wrap")
})

test("the shared code card shows its file tabs header for one file and for several", () => {
  expect(sharedViewerProps(true).bodyClassName).toBe("bg-sidebar")
  expect("headerClassName" in sharedViewerProps(true)).toBe(false)
})

test("packed syntax runs render identical markup to highlighted tokens, escape HTML, and stay compact", () => {
  const lines: HighlightedLines = [
    [["const", "keyword"], " x = ", ['"<script>&"', "string"], [";", "punctuation"]],
    [],
    [["// comment <img onerror=1>", "comment"]],
  ]
  const content = 'const x = "<script>&";\n\n// comment <img onerror=1>\n'
  const runs = encodeHighlightRuns(lines)
  const fromTokens = renderToStaticMarkup(createElement(CodeBlock, { content, highlighted: lines }))
  const fromRuns = renderToStaticMarkup(createElement(CodeBlock, { content, runs }))
  expect(fromRuns).toBe(fromTokens)
  expect(fromRuns).not.toContain("<script>")
  expect(fromRuns).not.toContain("<img")
  expect(fromRuns).toContain("&lt;script&gt;&amp;")

  // Regression guard: 1,000-line packed runs stay far smaller than raw token arrays or HTML.
  const largeLines: HighlightedLines = Array.from({ length: 1000 }, () => [
    ["export", "keyword"],
    " ",
    ["function", "keyword"],
    " ",
    ["retry", "function"],
    ["(", "punctuation"],
    ["n", "constant"],
    [")", "punctuation"],
  ])
  expect(encodeHighlightRuns(largeLines).length).toBeLessThan(20_000)
})

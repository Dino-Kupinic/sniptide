import { describe, expect, test } from "bun:test"

import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

import { CodeBlock, encodeHighlightRuns } from "@/components/paste/code-block"
import {
  grammarFor,
  highlightFiles,
  highlightFilesCached,
  highlightFilesRuns,
  highlightFilesRunsCached,
  packedToRunString,
  packRuns,
} from "@/lib/highlight/highlight"
import type { HighlightedLines } from "@/lib/highlight/types"

const samples: Record<string, { name: string; code: string }> = {
  typescript: {
    name: "a.ts",
    code: "const answer: number = 42 // done\nexport function f(x: string) { return x + 1 }",
  },
  javascript: {
    name: "a.js",
    code: "const f = (x) => x.map((y) => y + 1)\nconsole.log('hi', null)",
  },
  sql: { name: "a.sql", code: "SELECT id, name FROM users WHERE id = 1 -- first" },
  shell: { name: "a.sh", code: 'export PORT=3000\nif [ -n "$HOME" ]; then echo "$HOME"; fi' },
  python: { name: "a.py", code: 'def f(x: int) -> str:\n    return f"{x}"  # comment' },
  nginx: {
    name: "nginx.conf",
    code: "server {\n  listen 80;\n  location / { proxy_pass http://app; }\n}",
  },
  docker: {
    name: "Dockerfile",
    code: 'FROM node:24-slim\nRUN bun install\nCMD ["node", "server.js"]',
  },
  yaml: { name: "a.yaml", code: "services:\n  web:\n    image: node:24\n    ports: [3000]" },
  go: { name: "a.go", code: 'package main\n\nfunc main() {\n\tfmt.Println("hi", 1)\n}' },
  hcl: { name: "main.hcl", code: 'resource "aws_s3_bucket" "b" {\n  bucket = "x"\n}' },
  json: { name: "a.json", code: '{ "name": "sniptide", "private": true, "n": 1 }' },
  markdown: {
    name: "a.md",
    code: "# Title\n\nSome `code` and a [link](https://example.com)\n\n- item",
  },
}

const text = (lines: HighlightedLines) =>
  lines.map((line) => line.map((token) => (typeof token === "string" ? token : token[0])).join(""))

describe("highlightFiles", () => {
  for (const [language, { name, code }] of Object.entries(samples)) {
    test(`colours ${language} and keeps every character`, async () => {
      const [file] = await highlightFiles([{ name, language, content: code }])
      expect(file?.lines).toBeDefined()
      expect(text(file?.lines ?? [])).toEqual(code.split("\n"))
      expect(file?.lines?.flat().some((token) => Array.isArray(token))).toBe(true)
    })
  }

  test("leaves plain text alone", async () => {
    const files = [{ name: "notes.txt", language: "text", content: "hello" }]
    expect(await highlightFiles(files)).toEqual(files)
  })

  test("drops one trailing newline, like the code view", async () => {
    const [file] = await highlightFiles([
      { name: "a.json", language: "json", content: '{ "a": 1 }\n' },
    ])
    expect(file?.lines).toHaveLength(1)
  })

  test("skips files too large to ship as tokens", async () => {
    const content = "const a = 1\n".repeat(2001)
    const [file] = await highlightFiles([{ name: "big.ts", language: "typescript", content }])
    expect(file?.lines).toBeUndefined()
  })

  test("picks a closer grammar from the file name", () => {
    expect(grammarFor({ name: "App.tsx", language: "typescript" })).toBe("tsx")
    expect(grammarFor({ name: "App.jsx", language: "javascript" })).toBe("jsx")
    expect(grammarFor({ name: "main.tf", language: "hcl" })).toBe("terraform")
    expect(grammarFor({ name: "docker-compose.yml", language: "docker" })).toBe("yaml")
    expect(grammarFor({ name: "Dockerfile", language: "docker" })).toBe("docker")
    expect(grammarFor({ name: "notes.txt", language: "text" })).toBeUndefined()
  })

  test("highlightFilesCached returns null on miss and cached tokens synchronously on hit", async () => {
    const file = {
      name: "cached-check.ts",
      language: "typescript",
      content: "export const cachedCheck = 123456",
    }
    expect(highlightFilesCached([file])).toBeNull()
    const highlighted = await highlightFiles([file])
    const cached = highlightFilesCached([file])
    expect(cached).toEqual(highlighted)
    expect(highlightFilesCached([{ name: "notes.txt", language: "text", content: "hi" }])).toEqual([
      { name: "notes.txt", language: "text", content: "hi" },
    ])
    expect(
      highlightFilesCached([{ name: "doc.md", language: "markdown", content: "# hi" }]),
    ).toBeNull()
  })

  test("highlightFilesRunsCached returns null on cold files so share pages stream, then hits synchronously", async () => {
    const codeFile = {
      name: "stream-check.ts",
      language: "typescript",
      content: "export const streamCheck = 987654",
    }
    const mdFile = {
      name: "readme.md",
      language: "markdown",
      content: "# Stream check\n\n```ts\nconst ok = true\n```",
    }
    expect(highlightFilesRunsCached([codeFile])).toBeNull()
    expect(highlightFilesRunsCached([mdFile])).toBeNull()

    const highlightedCode = await highlightFilesRuns([codeFile])
    expect(highlightFilesRunsCached([codeFile])).toEqual(highlightedCode)

    const highlightedMd = await highlightFilesRuns([mdFile])
    expect(highlightFilesRunsCached([mdFile])).toEqual(highlightedMd)
  })

  test("packedToRunString matches encodeHighlightRuns and rejects damaged runs", async () => {
    const code = "const x = 1\n// comment\nexport function hi(n: string) { return n }"
    const [file] = await highlightFiles([{ name: "a.ts", language: "typescript", content: code }])
    expect(file?.lines).toBeDefined()
    const packed = packRuns(file?.lines ?? [])
    expect(packedToRunString(code, packed)).toBe(encodeHighlightRuns(file?.lines ?? []))
    expect(packedToRunString(code.replaceAll("\n", "\r\n"), packed)).toBe(
      encodeHighlightRuns(file?.lines ?? []),
    )

    // Highlighted run output matches direct highlightFilesRuns().
    const [runFile] = await highlightFilesRuns([
      { name: "a.ts", language: "typescript", content: `${code}\n` },
    ])
    expect(runFile?.runs).toBe(encodeHighlightRuns(file?.lines ?? []))

    // Mismatched line count, out-of-bounds length, negative length, and invalid role return null.
    expect(packedToRunString(code, packed.slice(0, 1))).toBeNull()
    expect(packedToRunString(code, [...packed, []])).toBeNull()
    expect(packedToRunString("abc", [[4, 0]])).toBeNull()
    expect(packedToRunString("abc", [[-1, 0]])).toBeNull()
    expect(packedToRunString("abc", [[3, 99]])).toBeNull()
  })

  test("packed syntax runs render identical CodeBlock markup to tokens, escape HTML, and stay compact", () => {
    const lines: HighlightedLines = [
      [["const", "keyword"], " x = ", ['"<script>&"', "string"], [";", "punctuation"]],
      [],
      [["// comment <img onerror=1>", "comment"]],
    ]
    const content = 'const x = "<script>&";\n\n// comment <img onerror=1>\n'
    const runs = encodeHighlightRuns(lines)
    const fromTokens = renderToStaticMarkup(
      createElement(CodeBlock, { content, highlighted: lines }),
    )
    const fromRuns = renderToStaticMarkup(createElement(CodeBlock, { content, runs }))
    expect(fromRuns).toBe(fromTokens)
    expect(fromRuns).toContain('data-slot="code-row"')
    expect(fromRuns).not.toContain("<script>")
    expect(fromRuns).not.toContain("<img")
    expect(fromRuns).toContain("&lt;script&gt;&amp;")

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
})

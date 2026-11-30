<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Local workflow

- Fumadocs documentation site (MDX in `content/docs`, sidebar order in each folder's `meta.json`). Dev server: port `3001`.
- After editing MDX: run `bun run test:docs` (checks links, anchors, sidebar membership, and drift against `.env.example`, CLI, MCP, and `/api/v1`) and `bun --filter docs build` (compiles MDX).
- Run `bun --filter docs last-modified` after adding or updating pages so `lib/last-modified.json` stays current.

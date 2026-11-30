<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Local workflow

- Dev server: port `3000`. Email previews: `bun --filter web email` (port `3002`).
- Single test file (preserves `bunfig.toml` preload): `cd apps/web && bun test ./test/<file>.test.ts`.
- Full web checks from repo root: `bun run test:web:unit`, `bun run test:web:integration` (requires `TEST_DATABASE_URL` ending in `_test`), `bun --filter web typecheck`.
- Route handlers under `app/api/` must be documented or marked internal in `lib/openapi.ts` (`test/openapi.test.ts` enforces this).
- Browser and token-API paste mutations share `lib/pastes/mutations.ts`; trace both adapters when changing contracts.
- User-facing copy lives in `messages/<locale>/` and must stay complete across locales (`test/i18n.test.ts`).

import type { Visibility } from "@/lib/pastes/types"

// The example data a demo instance starts with and returns to on every reset. Slugs are fixed so
// links to the examples keep working across resets.

interface DemoFile {
  name: string
  language: string
  content: string
}

export interface DemoPaste {
  slug: string
  title: string
  description: string
  visibility: Visibility
  collection: string | null
  tags: string[]
  files: DemoFile[]
  // How long ago it was made, in hours.
  ageHours: number
  views: number
  uniqueViews: number
  starred?: boolean
  // Days from the seed until it expires, for pastes that show off expiry.
  expiresInDays?: number
  // The agent that wrote it over MCP, for pastes that fill the Agent pastes widget.
  agent?: "claude_code" | "codex"
  burnAfterRead?: boolean
  // Shown on the welcome paste, because every visitor needs it to open the paste.
  password?: string
  // The paste's history, oldest first. The last entry holds the current files. Without it the
  // paste has the single "Created" revision every new paste gets.
  revisions?: DemoRevision[]
}

export interface DemoRevision {
  message: string
  ageHours: number
  files: DemoFile[]
}

// The password of the demo-locked example. It is public on purpose: the paste shows off the
// unlock screen, and the welcome paste tells visitors what to type.
export const DEMO_PASTE_PASSWORD = "sniptide-demo"

const RATE_LIMIT_CURRENT = `import type { NextFunction, Request, Response } from "express"

const hits = new Map<string, { count: number; resetAt: number }>()

// Allows \`limit\` requests per client per window and tells the client when to retry.
export function rateLimit(limit: number, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    const key = req.ip ?? "unknown"
    const entry = hits.get(key)
    if (!entry || entry.resetAt < now) {
      hits.set(key, { count: 1, resetAt: now + windowMs })
      return next()
    }
    entry.count += 1
    if (entry.count > limit) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000))
      return res.status(429).end()
    }
    next()
  }
}
`

export const DEMO_COLLECTIONS = [
  { slug: "snippets", name: "Snippets", icon: "grid", hue: "blue" },
  { slug: "configs", name: "Configs", icon: "bars", hue: "teal" },
  { slug: "incidents", name: "Incidents", icon: "target", hue: "orange" },
] as const

export const DEMO_PASTES: DemoPaste[] = [
  {
    slug: "demo-debounce",
    title: "Debounce hook for React",
    description: "A tiny useDebouncedValue hook with a typed generic.",
    visibility: "public",
    collection: "snippets",
    tags: ["react", "hooks"],
    ageHours: 30 * 24,
    views: 482,
    uniqueViews: 311,
    starred: true,
    files: [
      {
        name: "use-debounced-value.ts",
        language: "typescript",
        content: `import { useEffect, useState } from "react"

// Returns \`value\`, but only after it has stopped changing for \`delay\` milliseconds.
export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])

  return debounced
}
`,
      },
      {
        name: "example.tsx",
        language: "typescript",
        content: `export function Search() {
  const [query, setQuery] = useState("")
  const debounced = useDebouncedValue(query)
  const results = useSearch(debounced)

  return <input value={query} onChange={(event) => setQuery(event.target.value)} />
}
`,
      },
    ],
  },
  {
    slug: "demo-paginate",
    title: "Keyset pagination in Postgres",
    description: "Page through a big table without OFFSET getting slower.",
    visibility: "public",
    collection: "snippets",
    tags: ["postgres", "sql"],
    ageHours: 12 * 24,
    views: 1204,
    uniqueViews: 876,
    starred: true,
    files: [
      {
        name: "page.sql",
        language: "sql",
        content: `-- Page 1
SELECT id, title, created_at
FROM paste
ORDER BY created_at DESC, id DESC
LIMIT 20;

-- The next page: pass the last row's values back in.
SELECT id, title, created_at
FROM paste
WHERE (created_at, id) < ($1, $2)
ORDER BY created_at DESC, id DESC
LIMIT 20;
`,
      },
    ],
  },
  {
    slug: "demo-retry",
    title: "Retry with exponential backoff",
    description: "Wraps any async call. Gives up after a few tries.",
    visibility: "unlisted",
    collection: "snippets",
    tags: ["typescript", "network"],
    ageHours: 6 * 24,
    agent: "claude_code",
    views: 97,
    uniqueViews: 64,
    files: [
      {
        name: "retry.ts",
        language: "typescript",
        content: `export async function retry<T>(
  run: () => Promise<T>,
  { tries = 4, baseMs = 200 }: { tries?: number; baseMs?: number } = {},
): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await run()
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, baseMs * 2 ** attempt))
    }
  }
  throw lastError
}
`,
      },
    ],
  },
  {
    slug: "demo-compose",
    title: "docker-compose for a Node app + Postgres",
    description: "Healthcheck-gated startup so the app waits for the database.",
    visibility: "public",
    collection: "configs",
    tags: ["docker", "postgres"],
    ageHours: 20 * 24,
    views: 733,
    uniqueViews: 540,
    files: [
      {
        name: "docker-compose.yml",
        language: "yaml",
        content: `services:
  db:
    image: postgres:18-alpine
    environment:
      POSTGRES_PASSWORD: example
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      retries: 10

  app:
    build: .
    depends_on:
      db:
        condition: service_healthy
    environment:
      DATABASE_URL: postgres://postgres:example@db:5432/postgres
    ports:
      - "3000:3000"
`,
      },
    ],
  },
  {
    slug: "demo-nginx",
    title: "nginx reverse proxy with caching",
    description: "Proxy to an upstream app and cache static assets for a week.",
    visibility: "private",
    collection: "configs",
    tags: ["nginx"],
    ageHours: 9 * 24,
    views: 12,
    uniqueViews: 3,
    files: [
      {
        name: "nginx.conf",
        language: "nginx",
        content: `server {
  listen 80;
  server_name example.com;

  location /static/ {
    proxy_pass http://app:3000;
    proxy_cache static;
    proxy_cache_valid 200 7d;
  }

  location / {
    proxy_pass http://app:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
`,
      },
    ],
  },
  {
    slug: "demo-postmortem",
    title: "Postmortem: elevated 5xx on checkout",
    description: "Timeline and follow-ups. Kept private to the team.",
    visibility: "private",
    collection: "incidents",
    tags: ["postmortem"],
    ageHours: 3 * 24,
    agent: "claude_code",
    views: 8,
    uniqueViews: 2,
    files: [
      {
        name: "postmortem.md",
        language: "markdown",
        content: `# Elevated 5xx on checkout

**Impact:** about 4% of checkout requests failed for 22 minutes.

## Timeline
- 14:02 A deploy raised the connection pool size from 10 to 40.
- 14:09 Postgres hit its connection limit; new requests started failing.
- 14:24 Rolled back the deploy. Errors stopped.

## Follow-ups
- Alert on connection saturation, not just error rate.
- Size the pool against \`max_connections\` in CI.
`,
      },
    ],
  },
  {
    slug: "demo-scratch",
    title: "Scratch: shell one-liners",
    description: "Expires in a week. Try the expiry options in the editor.",
    visibility: "unlisted",
    collection: null,
    tags: ["shell"],
    ageHours: 5,
    agent: "codex",
    views: 4,
    uniqueViews: 1,
    expiresInDays: 7,
    files: [
      {
        name: "notes.sh",
        language: "shell",
        content: `# Largest files in the current directory
du -ah . | sort -rh | head -n 10

# Who is listening on port 3000?
lsof -i :3000

# Follow the last 100 log lines
tail -n 100 -f app.log
`,
      },
    ],
  },
  {
    slug: "demo-burn",
    title: "Staging database login",
    description: "Burns after one read. The demo brings it back at the next reset.",
    visibility: "unlisted",
    collection: "configs",
    tags: ["burn-after-read"],
    ageHours: 2,
    views: 0,
    uniqueViews: 0,
    burnAfterRead: true,
    files: [
      {
        name: ".env.staging",
        language: "dotenv",
        content: `# Example values. Nothing here opens a real database.
DATABASE_URL=postgres://app:example-only@staging-db.internal:5432/app
REDIS_URL=redis://staging-cache.internal:6379/0
`,
      },
    ],
  },
  {
    slug: "demo-locked",
    title: "Production deploy runbook",
    description: "Protected with a password. The welcome paste has it.",
    visibility: "unlisted",
    collection: "incidents",
    tags: ["runbook", "password"],
    ageHours: 9 * 24,
    views: 37,
    uniqueViews: 12,
    password: DEMO_PASTE_PASSWORD,
    files: [
      {
        name: "deploy.md",
        language: "markdown",
        content: `# Deploy to production

1. Merge to \`main\` and wait for CI to pass.
2. Tag the release: \`git tag v1.8.0 && git push --tags\`.
3. Watch the rollout dashboard until every replica reports healthy.
4. If errors climb, roll back with \`./scripts/rollback.sh v1.7.4\`.
`,
      },
    ],
  },
  {
    slug: "demo-revisions",
    title: "Rate limiter middleware",
    description: "Edited twice. Open Revisions to compare versions or restore one.",
    visibility: "public",
    collection: "snippets",
    tags: ["typescript", "express"],
    ageHours: 6 * 24,
    views: 412,
    uniqueViews: 288,
    revisions: [
      {
        message: "Created",
        ageHours: 6 * 24,
        files: [
          {
            name: "rate-limit.ts",
            language: "typescript",
            content: `const hits = new Map<string, number>()

export function rateLimit(limit: number) {
  return (req, res, next) => {
    const count = (hits.get(req.ip) ?? 0) + 1
    hits.set(req.ip, count)
    if (count > limit) return res.status(429).end()
    next()
  }
}
`,
          },
        ],
      },
      {
        message: "Edited",
        ageHours: 4 * 24,
        files: [
          {
            name: "rate-limit.ts",
            language: "typescript",
            content: `import type { NextFunction, Request, Response } from "express"

const hits = new Map<string, { count: number; resetAt: number }>()

export function rateLimit(limit: number, windowMs = 60_000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    const entry = hits.get(req.ip)
    if (!entry || entry.resetAt < now) {
      hits.set(req.ip, { count: 1, resetAt: now + windowMs })
      return next()
    }
    entry.count += 1
    if (entry.count > limit) return res.status(429).end()
    next()
  }
}
`,
          },
        ],
      },
      {
        message: "Edited",
        ageHours: 20,
        files: [
          {
            name: "rate-limit.ts",
            language: "typescript",
            content: RATE_LIMIT_CURRENT,
          },
        ],
      },
    ],
    files: [
      {
        name: "rate-limit.ts",
        language: "typescript",
        content: RATE_LIMIT_CURRENT,
      },
    ],
  },
  {
    slug: "demo-readme",
    title: "README for a CLI tool",
    description: "Markdown renders with tables, task lists and highlighted code.",
    visibility: "public",
    collection: null,
    tags: ["markdown", "docs"],
    ageHours: 3 * 24,
    views: 268,
    uniqueViews: 190,
    starred: true,
    files: [
      {
        name: "README.md",
        language: "markdown",
        content: `# tidy

\`tidy\` sorts the imports in every file you pass it and exits non-zero when anything moved, so CI
can catch unsorted files.

## Install

\`\`\`bash
npm install --global tidy-imports
\`\`\`

## Options

| Flag | Default | What it does |
| --- | --- | --- |
| \`--check\` | off | Reports files that would change and writes nothing |
| \`--groups\` | \`builtin,external,local\` | The order of import groups |
| \`--quiet\` | off | Prints only errors |

## Roadmap

- [x] TypeScript and JavaScript
- [x] Config file support
- [ ] Python
- [ ] An editor extension

> Run \`tidy --check .\` in CI and \`tidy .\` before you commit.
`,
      },
    ],
  },
  {
    slug: "demo-gist",
    title: "fzf git helpers",
    description: "Imported from gist 4f3c2a9e8b7d6c5f1a0e. Use Import gist to bring in your own.",
    visibility: "public",
    collection: "snippets",
    tags: ["shell", "git", "fzf"],
    ageHours: 12 * 24,
    views: 154,
    uniqueViews: 101,
    files: [
      {
        name: "git-fzf.sh",
        language: "shell",
        content: `# Check out a branch picked with fzf
gb() {
  git branch --sort=-committerdate | fzf --height 40% | xargs git checkout
}

# Show a commit picked from the log
gl() {
  git log --oneline --color=always | fzf --ansi --preview 'git show --color=always {1}' |
    awk '{print $1}' | xargs git show
}
`,
      },
      {
        name: "README.md",
        language: "markdown",
        content: `Source these from your shell profile, then run \`gb\` or \`gl\` in any repository.
`,
      },
    ],
  },
  {
    slug: "demo-welcome",
    title: "Welcome to the Sniptide demo",
    description: "Start here. Everything in this account is shared and resets regularly.",
    visibility: "public",
    collection: null,
    tags: ["demo"],
    ageHours: 35 * 24,
    views: 2150,
    uniqueViews: 1432,
    starred: true,
    files: [
      {
        name: "welcome.md",
        language: "markdown",
        content: `# Welcome to Sniptide

You're signed in to a shared guest account, so you can try everything without signing up.

- Press **New paste** to share a snippet. Pick when it expires and who can see it.
- Open a paste and check **Analytics** to see how often it was read.
- File pastes into **Collections** and star the ones you want to find again.
- Open the link of **Production deploy runbook** and unlock it with \`${DEMO_PASTE_PASSWORD}\`.
- **Staging database login** burns after one read. It comes back at the next reset.

Other visitors use this account too, and it resets to this example data on a schedule.
Don't paste anything private here. To keep your own pastes, self-host Sniptide or create an account
on your own instance.
`,
      },
    ],
  },
]

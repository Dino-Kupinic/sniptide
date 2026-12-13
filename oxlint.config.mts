import cloudflare from "@cloudflare/oxlint-config"
import { defineConfig } from "oxlint"

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  globals: {
    Bun: "readonly",
  },
  ignorePatterns: [
    ...(cloudflare.ignorePatterns ?? []),
    "**/.next/**",
    "**/.source/**",
    "**/dist/**",
    "**/migrations/**",
    "apps/web/public/languages/**",
    "integrations/zapier/**",
    "packages/sdk-python/**",
    "plugins/raycast/**",
  ],
  options: {
    ...cloudflare.options,
    // Type-checking runs separately after `next typegen` via `bun run typecheck`.
    typeCheck: false,
  },
  rules: {
    // Carried over from the previous Biome configuration.
    "max-depth": "error",
    "max-nested-callbacks": "error",
    "no-else-return": "error",
    "no-empty": ["error", { allowEmptyCatch: true }],
    "no-lonely-if": "error",
    "no-param-reassign": "error",

    // Structured server logs use console.error/warn/info across Next.js route handlers and libs.
    "no-console": ["error", { allow: ["warn", "error", "info"] }],

    // Codebase conventions differ from @nkzw/oxlint-config stylistic defaults.
    "@nkzw/no-instanceof": "off",
    curly: "off",
    "import/consistent-type-specifier-style": "off",
    "import/no-namespace": "off",
    "no-promise-executor-return": "off",
    "quality/no-array-filter-map": "off",
    "quality/no-chained-type-assertions": "off",
    "quality/no-conditional-empty-object-spread": "off",
    "quality/no-reflect-apply": "off",
    "quality/no-reflect-get": "off",
    "quality/no-unknown-returns": "off",
    "quality/no-unsafe-dictionary-type": "off",
    "react/no-unescaped-entities": "off",
    "react/purity": "off",
    "react/refs": "off",
    "react/set-state-in-effect": "off",
    "react/static-components": "off",
    "typescript/array-type": "off",
    "typescript/no-misused-promises": ["error", { checksVoidReturn: false }],
    "typescript/no-misused-spread": "off",
    "typescript/no-unnecessary-type-assertion": "off",
    "typescript/no-unsafe-argument": "off",
    "typescript/no-unsafe-assignment": "off",
    "typescript/no-unsafe-call": "off",
    "typescript/no-unsafe-member-access": "off",
    "typescript/no-unsafe-return": "off",
    "typescript/no-unsafe-type-assertion": "off",
    "typescript/unbound-method": "off",
    "typescript/use-unknown-in-catch-callback-variable": "off",
    "unicorn/catch-error-name": "off",
    "unicorn/consistent-function-scoping": "off",
    "unicorn/numeric-separators-style": "off",
    "unicorn/prefer-import-meta-properties": "off",
    "unicorn/prefer-string-raw": "off",
    "unicorn/prefer-string-replace-all": "off",
  },
  overrides: [
    {
      // Stricter size and complexity limits for core paste and API modules.
      files: ["apps/web/lib/pastes/**/*.ts", "apps/web/lib/api/**/*.ts"],
      rules: {
        "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
        "max-lines-per-function": ["error", { max: 80, skipBlankLines: true, skipComments: true }],
        "max-params": ["error", { max: 4 }],
        "no-empty": "error",
        "no-nested-ternary": "error",
        "typescript/no-unnecessary-condition": "error",
        "typescript/no-unsafe-return": "error",
      },
    },
    {
      files: ["apps/web/lib/pastes/language-data.ts"],
      rules: {
        "max-lines": "off",
        "max-lines-per-function": "off",
        "max-params": "off",
        "no-empty": ["error", { allowEmptyCatch: true }],
        "no-nested-ternary": "off",
        "typescript/no-unnecessary-condition": "off",
        "typescript/no-unsafe-return": "off",
      },
    },
    {
      // CLI binaries, scripts, and DB CLIs write directly to stdout/stderr.
      files: [
        "scripts/**",
        "**/scripts/**",
        "packages/cli/src/**",
        "packages/mcp/src/**",
        "packages/db/src/*-cli.ts",
      ],
      rules: {
        "no-console": "off",
      },
    },
    {
      // Test suites and fixtures use dynamic mocks, bun:test assertions, and node:test promises.
      files: [
        "**/test/**/*.{ts,tsx,mjs}",
        "**/tests/**/*.{ts,tsx,mjs}",
        "**/*.{test,spec,integration,e2e}.{ts,tsx,mjs}",
        "scripts/test-*.mjs",
      ],
      rules: {
        "no-console": "off",
        "react/no-children-prop": "off",
        "react/rules-of-hooks": "off",
        "typescript/await-thenable": "off",
        "typescript/no-explicit-any": "off",
        "typescript/no-floating-promises": "off",
        "typescript/no-non-null-assertion": "off",
        "typescript/only-throw-error": "off",
        "typescript/require-array-sort-compare": "off",
        "typescript/return-await": "off",
        "unicorn/no-array-fill-with-reference-type": "off",
        "unicorn/no-useless-spread": "off",
        "unicorn/prefer-set-has": "off",
      },
    },
  ],
})

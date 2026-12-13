import path from "node:path"

import type { NextConfig } from "next"
import createNextIntlPlugin from "next-intl/plugin"

import { PASTE_REQUEST_BYTES } from "./lib/request-body"

const isDev = process.env.NODE_ENV === "development"

// Without nonces, so pages stay as they render today; Next's inline bootstrap scripts need
// 'unsafe-inline', and React needs 'unsafe-eval' in development only. img-src allows https for
// the avatars GitHub and Google hand over at sign-up and for template artwork, plus a templates
// site on localhost in development.
const contentSecurityPolicy = (frameAncestors: string) =>
  [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data: https:${isDev ? " http://localhost:*" : ""}`,
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ")

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  // Browsers ignore it over plain http, so local and self-hosted http setups are unaffected.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
]

// A paste's embed view, /<slug>/embed, is the one page other sites may frame. The app's own routes
// with a dynamic second segment are left out, so /pastes/embed (a paste named "embed") stays
// unframeable. `framedPath` matches every other path, exactly the complement.
const appSegments = "(?:pastes|collections|secrets|secret-share)"
const embedPath = `/:slug((?!${appSegments}/)[A-Za-z0-9_-]+)/embed`
const framedPath = `/:path((?!(?!${appSegments}/)[A-Za-z0-9_-]+/embed$).*)`

const nextConfig: NextConfig = {
  // Self-contained server for the Docker image (apps/web/.next/standalone). Tracing from the
  // repo root so the workspace packages are included.
  output: "standalone",
  // Embed the release in server code too: the runtime image has no build-stage environment, and
  // bug reports name the version they came from.
  // SNIPTIDE_VERSION is the release tag, set only on images built from one (publish-docker.yml).
  env: {
    DEPLOYMENT_VERSION: process.env.DEPLOYMENT_VERSION || "development",
    SNIPTIDE_VERSION: process.env.SNIPTIDE_VERSION || "",
  },
  deploymentId: process.env.DEPLOYMENT_VERSION || undefined,
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  // No route uses next/image optimization; keeping sharp and libvips out shrinks the runtime image.
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    "/*": ["**/sharp/**", "**/@img/**"],
  },
  // Keep Shiki and its 242 grammar modules external on the server so Turbopack does not
  // duplicate them into server/chunks and server/chunks/ssr (~40 MiB smaller standalone output).
  serverExternalPackages: ["@shikijs/langs", "shiki"],
  // Next's tracer cannot infer these runtime asset reads, so include them in the standalone build.
  outputFileTracingIncludes: {
    // The support assistant answers from the docs pages (lib/support/docs.ts).
    "/api/support/chat": ["../docs/content/docs/**/*.mdx"],
    "/[slug]/preview": ["./assets/fonts/**/*", "../../packages/ui/src/fonts/PaperMono-Regular.ttf"],
    // Country flags for /analytics are read on demand from flag-icons instead of bundled into static CSS.
    "/analytics": ["./node_modules/flag-icons/flags/4x3/*.svg"],
  },
  // Keeps the dev badge clear of the sidebar's account menu.
  devIndicators: { position: "bottom-right" },
  poweredByHeader: false,
  experimental: {
    // Load route modules on first request instead of importing all routes at startup, cutting
    // idle RAM and cold-start event-loop blocking.
    preloadEntriesOnStart: false,
    // The editor saves pastes through Server Actions, which refuse bodies over 1 MB by default.
    // That is below a full paste at the default MAX_PASTE_SIZE once it is encoded, so actions take
    // the same ceiling as the REST API, and pasteSchema still enforces MAX_PASTE_SIZE itself.
    serverActions: { bodySizeLimit: PASTE_REQUEST_BYTES },
  },
  transpilePackages: ["@workspace/auth", "@workspace/db", "@workspace/email", "@sniptide/ui"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        // Per-pull-request preview deployments (pr-<number>.<domain>, or <number>.preview.<domain>
        // from a PREVIEW_URL_TEMPLATE) are for reviewers. Every response, including the API and
        // static files, asks search engines to keep them out. The host is read per request, so one
        // image serves both previews and production.
        source: "/:path*",
        has: [{ type: "host", value: "(pr-.*|[0-9]+\\..*)" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
      {
        // The API description stays reachable for agents and tools and out of search results.
        source: "/api/openapi.json",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
      {
        source: framedPath,
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy("'none'") },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      {
        // readEmbedPaste only serves pastes that are safe to show inside another site.
        source: embedPath,
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy("*") }],
      },
      {
        // Email clients load these fonts from a message, which has no origin of this app, and
        // browsers refuse cross-origin web fonts without this header.
        source: "/email/fonts/:file",
        headers: [
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      ...["/secrets/:path*", "/secret-share/:path*"].map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      })),
    ]
  },
}

export default createNextIntlPlugin()(nextConfig)

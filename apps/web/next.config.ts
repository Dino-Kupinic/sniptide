import path from "node:path"

import type { NextConfig } from "next"
import createNextIntlPlugin from "next-intl/plugin"

import { PASTE_REQUEST_BYTES } from "./lib/request-body"

const isDev = process.env.NODE_ENV === "development"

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

  { key: "Strict-Transport-Security", value: "max-age=31536000" },
]

const appSegments = "(?:pastes|collections|secrets|secret-share)"
const embedPath = `/:slug((?!${appSegments}/)[A-Za-z0-9_-]+)/embed`
const framedPath = `/:path((?!(?!${appSegments}/)[A-Za-z0-9_-]+/embed$).*)`

const nextConfig: NextConfig = {
  output: "standalone",

  env: {
    DEPLOYMENT_VERSION: process.env.DEPLOYMENT_VERSION || "development",
    SNIPTIDE_VERSION: process.env.SNIPTIDE_VERSION || "",
  },
  deploymentId: process.env.DEPLOYMENT_VERSION || undefined,
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),

  images: { unoptimized: true },
  outputFileTracingExcludes: {
    "/*": ["**/sharp/**", "**/@img/**"],
  },

  serverExternalPackages: ["@shikijs/langs", "shiki"],

  outputFileTracingIncludes: {
    "/api/support/chat": ["../docs/content/docs/**/*.mdx"],
    "/[slug]/preview": ["./assets/fonts/**/*", "../../packages/ui/src/fonts/PaperMono-Regular.ttf"],

    "/analytics": ["./node_modules/flag-icons/flags/4x3/*.svg"],
  },

  devIndicators: { position: "bottom-right" },
  poweredByHeader: false,
  experimental: {
    preloadEntriesOnStart: false,

    serverActions: { bodySizeLimit: PASTE_REQUEST_BYTES },
  },
  transpilePackages: ["@workspace/auth", "@workspace/db", "@workspace/email", "@sniptide/ui"],
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/:path*",
        has: [{ type: "host", value: "(pr-.*|[0-9]+\\..*)" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      },
      {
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
        source: embedPath,
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy("*") }],
      },
      {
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

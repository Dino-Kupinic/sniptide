import "server-only"

import { z } from "zod"

import { EDITIONS, shareUrlForEdition } from "@/lib/edition"
import { isWebhookUrl } from "@/lib/pastes/webhook-url"
import { DEFAULT_RESOURCE_LINKS } from "@/lib/resource-links"

const UNITS: Record<string, number> = {
  b: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 ** 2,
  mb: 1024 ** 2,
  mib: 1024 ** 2,
  g: 1024 ** 3,
  gb: 1024 ** 3,
  gib: 1024 ** 3,
}

export function parseSize(value: string): number | null {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)\s*([a-z]*)$/i)
  if (!match) return null
  const unit = match[2]?.toLowerCase() || "b"
  const factor = UNITS[unit]
  if (factor === undefined) return null
  const bytes = Math.floor(Number(match[1]) * factor)
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null
}

const size = z.string().transform((value, ctx) => {
  const bytes = parseSize(value)
  if (bytes === null) {
    ctx.addIssue({ code: "custom", message: 'must be a size like "1MB", "512KB" or "2097152".' })
    return z.NEVER
  }
  return bytes
})

const NO_LIMIT = /^(0|unlimited|none|off)$/i

const sizeCap = z.string().transform((value, ctx) => {
  if (NO_LIMIT.test(value.trim())) return null
  const bytes = parseSize(value)
  if (bytes === null) {
    ctx.addIssue({
      code: "custom",
      message: 'must be a size like "100MB" or "unlimited".',
    })
    return z.NEVER
  }
  return bytes
})

const countCap = z.string().transform((value, ctx) => {
  const trimmed = value.trim()
  if (NO_LIMIT.test(trimmed)) return null
  const count = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isSafeInteger(count)) {
    ctx.addIssue({ code: "custom", message: 'must be a whole number like 1000 or "unlimited".' })
    return z.NEVER
  }
  return count
})

const flag = z.string().transform((value, ctx) => {
  const normalized = value.trim().toLowerCase()
  if (["true", "1", "yes", "on"].includes(normalized)) return true
  if (["false", "0", "no", "off"].includes(normalized)) return false
  ctx.addIssue({ code: "custom", message: 'must be "true" or "false".' })
  return z.NEVER
})

const signUpMode = z.string().transform((value, ctx): boolean | "first" => {
  const normalized = value.trim().toLowerCase()
  if (normalized === "first") return "first"
  if (["true", "1", "yes", "on"].includes(normalized)) return true
  if (["false", "0", "no", "off"].includes(normalized)) return false
  ctx.addIssue({ code: "custom", message: 'must be "true", "false" or "first".' })
  return z.NEVER
})

const origin = z.url({ message: "must be a full URL like https://sniptide.com." })

export const DEFAULT_ACCOUNT_STORAGE_BYTES = 100 * 1024 ** 2
export const DEFAULT_ACCOUNT_PASTES = 1000

const schema = z.object({
  SNIPTIDE_EDITION: z.enum(EDITIONS).default("selfhost"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  SMTP_SECURE: flag.optional(),
  SMTP_REQUIRE_TLS: flag.default(true),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().email().optional(),
  DATABASE_URL: z.string().optional(),
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(20),
  HTTP_ADMISSION_LIMIT: z.coerce.number().int().min(1).max(1024).default(64),
  LIVE_ADMISSION_LIMIT: z.coerce.number().int().min(1).max(4096).default(128),
  PROBE_ADMISSION_LIMIT: z.coerce.number().int().min(1).max(16).default(2),
  DATABASE_ADMISSION_QUEUE_LIMIT: z.coerce.number().int().min(0).max(4096).default(64),
  DATABASE_PROBE_RESERVE: z.coerce.number().int().min(1).max(16).default(1),
  DATABASE_MAINTENANCE_RESERVE: z.coerce.number().int().min(1).max(16).default(1),
  MIGRATIONS_DIR: z.string().optional(),

  BETTER_AUTH_SECRET: z.string().optional(),
  ABUSE_REPORTS_ENABLED: flag.default(false),
  MODERATION_OPENAI_API_KEY: z.string().optional(),
  MODERATION_MISTRAL_API_KEY: z.string().optional(),
  MODERATION_WEB_RISK_API_KEY: z.string().optional(),
  ENV_SECRETS_KEY: z.string().min(32, { message: "must be at least 32 characters." }).optional(),
  BETTER_AUTH_URL: origin.optional(),
  BETTER_AUTH_TRUSTED_ORIGINS: z.string().optional(),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_PREFIX: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, { message: "may only contain letters, digits, - and _." })
    .optional(),
  ALLOW_SIGN_UP: signUpMode.default(true),
  ALLOWED_EMAILS: z.string().optional(),
  SHARE_URL: origin.optional(),
  HOME_URL: z.url({ message: "must be a full URL like https://example.com/home." }).optional(),
  DEMO_MODE: flag.default(false),
  WELCOME_EMAIL: flag.default(true),
  WINBACK_EMAIL: flag.optional(),
  WINBACK_REPLY_TO: z.string().email().optional(),
  RESEND_API_KEY: z.string().optional(),
  RESEND_SEGMENT_ID: z.string().optional(),
  RESEND_TOPIC_UPDATES: z.string().optional(),
  RESEND_TOPIC_SURVEYS: z.string().optional(),
  RESEND_TOPIC_GUIDES: z.string().optional(),
  HOMEPAGE_URL: origin.default(DEFAULT_RESOURCE_LINKS.homepage),
  DOCS_URL: z
    .url({ message: "must be a full URL like https://docs.example.com." })
    .default(DEFAULT_RESOURCE_LINKS.documentation),
  HELP_URL: z
    .url({ message: "must be a full URL like https://example.com/support." })
    .default(DEFAULT_RESOURCE_LINKS.help),
  TEMPLATES_URL: z
    .url({ message: "must be a full URL like https://sniptide.com/templates." })
    .optional(),

  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SLACK_CLIENT_ID: z.string().optional(),
  SLACK_CLIENT_SECRET: z.string().optional(),
  SLACK_SIGNING_SECRET: z.string().optional(),
  LINEAR_CLIENT_ID: z.string().optional(),
  LINEAR_CLIENT_SECRET: z.string().optional(),
  NOTION_CLIENT_ID: z.string().optional(),
  NOTION_CLIENT_SECRET: z.string().optional(),

  GITHUB_TOKEN: z.string().optional(),
  SLACK_WEBHOOK_URL: z
    .string()
    .refine((value) => isWebhookUrl(value, "slack"), {
      message: "must be a Slack incoming webhook URL.",
    })
    .optional(),
  DISCORD_WEBHOOK_URL: z
    .string()
    .refine((value) => isWebhookUrl(value, "discord"), {
      message: "must be a Discord incoming webhook URL.",
    })
    .optional(),
  MAX_PASTE_SIZE: size.default(1024 * 1024),
  ACCOUNT_STORAGE_BYTES: sizeCap.default(DEFAULT_ACCOUNT_STORAGE_BYTES),
  ACCOUNT_PASTE_LIMIT: countCap.default(DEFAULT_ACCOUNT_PASTES),

  TERMS_URL: z.url({ message: "must be a full URL like https://example.com/terms." }).optional(),
  PRIVACY_URL: z
    .url({ message: "must be a full URL like https://example.com/privacy." })
    .optional(),
  OPERATOR_NAME: z.string().max(200).optional(),
  OPERATOR_ADDRESS: z.string().max(500).optional(),
  COPYRIGHT_EMAIL: z.string().email().optional(),

  TELEMETRY: z.enum(["on", "off"]).default("on"),
  TELEMETRY_ID: z.uuid().optional(),
  TELEMETRY_DEPLOYMENT: z.enum(["docker", "coolify", "other"]).default("other"),

  UPDATE_CHECK: z.enum(["on", "off"]).default("on"),

  POSTHOG_KEY: z.string().optional(),
  POSTHOG_HOST: origin.default("https://us.i.posthog.com"),

  EDGE_CACHE_TTL: z.coerce.number().int().min(0).max(86_400).default(0),
  CLOUDFLARE_ZONE_ID: z.string().trim().min(1).optional(),
  CLOUDFLARE_API_TOKEN: z.string().trim().min(1).optional(),

  LINEAR_API_KEY: z.string().optional(),
  LINEAR_TEAM_ID: z.string().optional(),
  LINEAR_PROJECT_ID: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  SUPPORT_PROVIDER: z.enum(["anthropic", "openai"]).optional(),
  SUPPORT_MODEL: z.string().optional(),
})

function supportAssistant(value: z.infer<typeof schema>) {
  const provider =
    value.SUPPORT_PROVIDER ??
    (value.ANTHROPIC_API_KEY ? "anthropic" : value.OPENAI_API_KEY ? "openai" : undefined)
  if (!provider) return undefined
  const apiKey = provider === "anthropic" ? value.ANTHROPIC_API_KEY : value.OPENAI_API_KEY
  if (!apiKey)
    throw new Error(
      `Invalid configuration: SUPPORT_PROVIDER=${provider} needs ${provider === "anthropic" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"}.`,
    )
  if (provider === "openai" && !value.SUPPORT_MODEL)
    throw new Error("Invalid configuration: OPENAI_API_KEY needs SUPPORT_MODEL, the model to use.")
  return { provider, apiKey, model: value.SUPPORT_MODEL ?? "claude-haiku-5-5" }
}

function moderationConfig(value: z.infer<typeof schema>) {
  const openai = value.MODERATION_OPENAI_API_KEY
  const mistral = value.MODERATION_MISTRAL_API_KEY
  const webRisk = value.MODERATION_WEB_RISK_API_KEY
  if (!openai && !mistral && !webRisk) return undefined
  return { openai, mistral, webRisk }
}

function oauth(clientId?: string, clientSecret?: string) {
  return clientId && clientSecret ? { clientId, clientSecret } : undefined
}

let validated: Config | undefined
export function getConfig(env: Record<string, string | undefined> = process.env): Config {
  if (env !== process.env || process.env.NODE_ENV !== "production") return parseConfig(env)
  validated ??= parseConfig(env)
  return validated
}

function parseConfig(env: Record<string, string | undefined>) {
  const present = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""),
  )
  const parsed = schema.safeParse(present)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`)
    throw new Error(`Invalid configuration:\n  ${problems.join("\n  ")}`)
  }
  const value = parsed.data
  if (
    value.ABUSE_REPORTS_ENABLED &&
    (!value.BETTER_AUTH_URL || !value.BETTER_AUTH_SECRET || value.BETTER_AUTH_SECRET.length < 32)
  ) {
    throw new Error(
      "Invalid configuration: ABUSE_REPORTS_ENABLED requires BETTER_AUTH_URL and BETTER_AUTH_SECRET (at least 32 characters).",
    )
  }
  if (
    value.DATABASE_POOL_SIZE > 2 &&
    value.DATABASE_PROBE_RESERVE + value.DATABASE_MAINTENANCE_RESERVE >= value.DATABASE_POOL_SIZE
  )
    throw new Error(
      "Invalid configuration: DATABASE_POOL_SIZE must exceed DATABASE_PROBE_RESERVE + DATABASE_MAINTENANCE_RESERVE.",
    )
  if (Boolean(value.RESEND_API_KEY) !== Boolean(value.RESEND_SEGMENT_ID))
    throw new Error(
      "Invalid configuration: product update emails need both RESEND_API_KEY and RESEND_SEGMENT_ID.",
    )
  const topicIds = [
    value.RESEND_TOPIC_UPDATES,
    value.RESEND_TOPIC_SURVEYS,
    value.RESEND_TOPIC_GUIDES,
  ]
  if (topicIds.some(Boolean) && !(topicIds.every(Boolean) && value.RESEND_SEGMENT_ID))
    throw new Error(
      "Invalid configuration: set RESEND_TOPIC_UPDATES, RESEND_TOPIC_SURVEYS and RESEND_TOPIC_GUIDES together, with RESEND_API_KEY and RESEND_SEGMENT_ID.",
    )
  const smtpPresent = [
    "SMTP_HOST",
    "SMTP_PORT",
    "SMTP_SECURE",
    "SMTP_REQUIRE_TLS",
    "SMTP_USER",
    "SMTP_PASSWORD",
    "SMTP_FROM",
  ].some((key) => present[key] !== undefined)
  if (
    smtpPresent &&
    (!value.SMTP_HOST ||
      !value.SMTP_FROM ||
      !value.BETTER_AUTH_URL ||
      !value.BETTER_AUTH_SECRET ||
      value.BETTER_AUTH_SECRET.length < 32 ||
      Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD))
  ) {
    throw new Error(
      "Invalid configuration: SMTP requires SMTP_HOST, SMTP_FROM, BETTER_AUTH_URL, BETTER_AUTH_SECRET (at least 32 characters), and paired SMTP_USER/SMTP_PASSWORD credentials.",
    )
  }

  const smtpSecure = value.SMTP_SECURE ?? value.SMTP_PORT === 465
  const smtpPort = value.SMTP_PORT ?? (smtpSecure ? 465 : 587)

  return {
    edition: value.SNIPTIDE_EDITION,
    smtp:
      smtpPresent && value.SMTP_HOST && value.SMTP_FROM
        ? {
            host: value.SMTP_HOST,
            port: smtpPort,
            from: value.SMTP_FROM,
            secure: smtpSecure,
            requireTLS: value.SMTP_REQUIRE_TLS,
            auth:
              value.SMTP_USER && value.SMTP_PASSWORD
                ? { user: value.SMTP_USER, pass: value.SMTP_PASSWORD }
                : undefined,
          }
        : undefined,
    databaseUrl: value.DATABASE_URL,
    admission: {
      http: value.HTTP_ADMISSION_LIMIT,
      probes: value.PROBE_ADMISSION_LIMIT,
      streams: value.LIVE_ADMISSION_LIMIT,
      database: value.DATABASE_POOL_SIZE,
      databaseQueue: value.DATABASE_ADMISSION_QUEUE_LIMIT,
      databaseProbes: value.DATABASE_PROBE_RESERVE,
      databaseMaintenance: value.DATABASE_MAINTENANCE_RESERVE,
    },
    migrationsDir: value.MIGRATIONS_DIR,
    authSecret: value.BETTER_AUTH_SECRET,
    envSecretsKey: value.ENV_SECRETS_KEY,
    appUrl: value.BETTER_AUTH_URL,
    trustedOrigins: value.BETTER_AUTH_TRUSTED_ORIGINS,
    cookieDomain: value.COOKIE_DOMAIN,
    cookiePrefix: value.COOKIE_PREFIX,
    allowSignUp: value.ALLOW_SIGN_UP,
    allowedEmails: value.ALLOWED_EMAILS,
    shareUrl: shareUrlForEdition(value.SHARE_URL, { edition: value.SNIPTIDE_EDITION }),
    homeUrl: value.HOME_URL,
    demoMode: value.DEMO_MODE,

    welcomeEmail: value.WELCOME_EMAIL,

    winback: {
      enabled: value.WINBACK_EMAIL ?? value.SNIPTIDE_EDITION === "cloud",
      replyTo: value.WINBACK_REPLY_TO,
    },

    broadcasts:
      value.RESEND_API_KEY && value.RESEND_SEGMENT_ID
        ? {
            apiKey: value.RESEND_API_KEY,
            segmentId: value.RESEND_SEGMENT_ID,

            topics:
              value.RESEND_TOPIC_UPDATES && value.RESEND_TOPIC_SURVEYS && value.RESEND_TOPIC_GUIDES
                ? {
                    update: value.RESEND_TOPIC_UPDATES,
                    survey: value.RESEND_TOPIC_SURVEYS,
                    guide: value.RESEND_TOPIC_GUIDES,
                  }
                : undefined,
          }
        : undefined,
    templatesUrl: value.TEMPLATES_URL,
    resourceLinks: {
      homepage: value.HOMEPAGE_URL,
      documentation: value.DOCS_URL,
      help: value.HELP_URL,
    },
    github: oauth(value.GITHUB_CLIENT_ID, value.GITHUB_CLIENT_SECRET),
    google: oauth(value.GOOGLE_CLIENT_ID, value.GOOGLE_CLIENT_SECRET),
    slack: oauth(value.SLACK_CLIENT_ID, value.SLACK_CLIENT_SECRET),
    slackSigningSecret: value.SLACK_SIGNING_SECRET,
    linear: oauth(value.LINEAR_CLIENT_ID, value.LINEAR_CLIENT_SECRET),
    notion: oauth(value.NOTION_CLIENT_ID, value.NOTION_CLIENT_SECRET),
    githubToken: value.GITHUB_TOKEN,
    webhooks: { slack: value.SLACK_WEBHOOK_URL, discord: value.DISCORD_WEBHOOK_URL },
    maxPasteBytes: value.MAX_PASTE_SIZE,

    accountLimits: {
      bytes: value.ACCOUNT_STORAGE_BYTES,
      pastes: value.ACCOUNT_PASTE_LIMIT,
    },

    abuseReportsEnabled: value.ABUSE_REPORTS_ENABLED,

    moderation: moderationConfig(value),
    legal: {
      termsUrl: value.TERMS_URL,
      privacyUrl: value.PRIVACY_URL,
      operator: value.OPERATOR_NAME
        ? { name: value.OPERATOR_NAME, address: value.OPERATOR_ADDRESS }
        : undefined,
      copyrightEmail: value.COPYRIGHT_EMAIL,
    },

    support: {
      linear:
        value.LINEAR_API_KEY && value.LINEAR_TEAM_ID
          ? {
              apiKey: value.LINEAR_API_KEY,
              team: value.LINEAR_TEAM_ID,
              project: value.LINEAR_PROJECT_ID,
            }
          : undefined,
      assistant: supportAssistant(value),
    },
    updateCheck: value.UPDATE_CHECK === "on",
    instanceTelemetry: {
      enabled: value.TELEMETRY === "on",
      id: value.TELEMETRY_ID,
      deployment: value.TELEMETRY_DEPLOYMENT,
    },

    edgeCache: {
      ttl: value.EDGE_CACHE_TTL,
      purge:
        value.CLOUDFLARE_ZONE_ID && value.CLOUDFLARE_API_TOKEN
          ? { zoneId: value.CLOUDFLARE_ZONE_ID, token: value.CLOUDFLARE_API_TOKEN }
          : undefined,
    },
    analytics: value.POSTHOG_KEY
      ? { key: value.POSTHOG_KEY, host: value.POSTHOG_HOST.replace(/\/$/, "") }
      : undefined,
  }
}

export type Config = ReturnType<typeof parseConfig>

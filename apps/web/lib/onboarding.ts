import type { Expiry, Visibility } from "@/lib/pastes/types"
import { defaultPreferences, type Preferences } from "@/lib/preferences"

export const SIGNUP_SOURCES = [
  "hacker_news",
  "reddit",
  "x",
  "friend",
  "ai_agent",
  "search",
  "other",
] as const

export const USE_CASES = ["agents", "sharing", "team", "exploring"] as const

export const AGENT_CLIENTS = ["claude_code", "codex", "cursor", "grok_bot", "other"] as const

export const ONBOARDING_STEPS = ["source", "use_case", "defaults", "first_paste", "agent"] as const

export type SignupSource = (typeof SIGNUP_SOURCES)[number]
export type SignupSourceAnswer = SignupSource | "skipped"
export type UseCase = (typeof USE_CASES)[number]
export type AgentClient = (typeof AGENT_CLIENTS)[number]
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export function isSignupSourceAnswer(value: unknown): value is SignupSourceAnswer {
  return value === "skipped" || SIGNUP_SOURCES.some((source) => source === value)
}

export function isUseCase(value: unknown): value is UseCase {
  return USE_CASES.some((useCase) => useCase === value)
}

export function onboardingStepNumber(step: OnboardingStep) {
  return ONBOARDING_STEPS.indexOf(step) + 1
}

export interface PasteDefaults {
  visibility: Visibility
  expiry: Expiry
}

export function pasteDefaultsOf(preferences: Preferences): PasteDefaults {
  return { visibility: preferences.defaultVisibility, expiry: preferences.defaultExpiry }
}

export const FIRST_PASTE_FILE = "README.md"

export function preferencesForUseCase(
  current: Preferences,
  previous: UseCase | null,
  next: UseCase,
): Preferences {
  const shipped = defaultPreferences.defaultExpiry
  if (next === "agents" && previous !== "agents" && current.defaultExpiry === shipped) {
    return { ...current, defaultExpiry: "never" }
  }
  if (previous === "agents" && next !== "agents" && current.defaultExpiry === "never") {
    return { ...current, defaultExpiry: shipped }
  }
  return current
}

export const ONBOARDING_WINDOW_DAYS = 14

export function agentSetup(origin: string) {
  const url = `${origin}/api/mcp`
  const config = btoa(JSON.stringify({ url }))
  return {
    url,
    claudeCode: `claude mcp add --transport http sniptide ${url}`,
    codex: `codex mcp add sniptide --url ${url}`,
    cursorLink: `cursor://anysphere.cursor-deeplink/mcp/install?name=sniptide&config=${encodeURIComponent(config)}`,
    grokBotLink: "https://grok.com/connectors",
  }
}

export function agentClientOf(value: string | null | undefined): AgentClient | null {
  return AGENT_CLIENTS.find((client) => client === value) ?? null
}

export function agentClientFromName(name: string): AgentClient {
  const value = name.toLowerCase()
  if (value.includes("claude")) return "claude_code"
  if (value.includes("codex") || value.includes("openai")) return "codex"
  if (value.includes("cursor")) return "cursor"
  if (value.includes("grok") || /\bxai\b/.test(value)) return "grok_bot"
  return "other"
}

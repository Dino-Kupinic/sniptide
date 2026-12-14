export interface TelemetryDeps {
  key: string

  host: string
  fetch: typeof fetch

  enabled(): boolean

  state: { get(key: string): unknown; update(key: string, value: unknown): PromiseLike<void> }

  properties: Record<string, string>
}

export const HOSTED_INSTANCE = "https://app.sniptide.com"
const ID_KEY = "sniptide.telemetry.id"
const INSTALLED_KEY = "sniptide.telemetry.installed"

export function createTelemetry(deps: TelemetryDeps) {
  async function distinctId() {
    const stored = deps.state.get(ID_KEY)
    if (typeof stored === "string" && stored) return stored
    const id = crypto.randomUUID()
    await deps.state.update(ID_KEY, id)
    return id
  }

  async function capture(event: string, properties: Record<string, string | boolean> = {}) {
    if (!deps.key || !deps.enabled()) return false
    try {
      const response = await deps.fetch(`${deps.host}/i/v0/e/`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: deps.key,
          event,
          distinct_id: await distinctId(),
          properties: {
            ...deps.properties,
            ...properties,
            surface: "vscode",
            $process_person_profile: false,
          },
        }),
      })
      return response.ok
    } catch {
      return false
    }
  }

  return {
    async installed() {
      if (deps.state.get(INSTALLED_KEY) === true) return
      if (await capture("vscode_extension_installed")) await deps.state.update(INSTALLED_KEY, true)
    },

    async connected(method: "oauth" | "token", instance: string) {
      await capture("vscode_extension_connected", {
        method,
        hosted: instance === HOSTED_INSTANCE,
      })
    },
  }
}

export type Telemetry = ReturnType<typeof createTelemetry>

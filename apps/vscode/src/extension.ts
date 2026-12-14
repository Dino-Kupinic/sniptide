import * as vscode from "vscode"

import { createAuth } from "./auth"
import { registerCommands } from "./commands"
import { createTelemetry } from "./lib/telemetry"
import { createSnippets } from "./snippets"

const POSTHOG_KEY = process.env.SNIPTIDE_POSTHOG_KEY ?? ""

const POSTHOG_HOST = "https://app.sniptide.com/api/analytics"

export async function activate(context: vscode.ExtensionContext) {
  const telemetry = createTelemetry({
    key: POSTHOG_KEY,
    host: POSTHOG_HOST,
    fetch,
    enabled: () => vscode.env.isTelemetryEnabled,
    state: context.globalState,
    properties: {
      editor: vscode.env.appName,
      extension_version: String(context.extension.packageJSON.version),
    },
  })
  const auth = createAuth(context, telemetry)
  const snippets = createSnippets(context, auth)
  registerCommands(context, auth, snippets)
  await auth.refresh()
  void telemetry.installed()
}

export function deactivate() {}

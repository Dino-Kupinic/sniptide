import { createSessions as create, type SessionDeps } from "@workspace/oauth-client/sessions"

export { type Account, type Session, SignedOutError } from "@workspace/oauth-client/sessions"

export const CLIENT_NAME = "Sniptide for VS Code"

export interface EditorSessionDeps extends Omit<SessionDeps, "clientName" | "authorize"> {
  authorize(url: string): Promise<string>
}

export function createSessions(deps: EditorSessionDeps) {
  return create({
    ...deps,
    clientName: CLIENT_NAME,
    authorize: async (url) => `https://callback.invalid/?${await deps.authorize(url)}`,
  })
}

import {
  createSessions as create,
  type OAuthSession,
  type SessionDeps,
} from "@workspace/oauth-client/sessions"

export { SignedOutError } from "@workspace/oauth-client/sessions"

const CLIENT_NAME = "Sniptide for Chrome"

export type Session = OAuthSession

export interface ExtensionSessionDeps extends Omit<SessionDeps, "clientName" | "storage"> {
  storage: {
    get(): Promise<Session | null>
    set(session: Session | null): Promise<void>
  }
}

export function createSessions(deps: ExtensionSessionDeps) {
  return create({ ...deps, clientName: CLIENT_NAME })
}

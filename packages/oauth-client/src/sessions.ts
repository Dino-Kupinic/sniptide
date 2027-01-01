import { SniptideClient, SniptideError } from "@sniptide/sdk"

import {
  authorizationUrl,
  createPkce,
  discover,
  type Endpoints,
  exchangeCode,
  OAuthError,
  randomToken,
  readCallback,
  refreshTokens,
  registerClient,
  revoke,
  type TokenSet,
} from "./index"

export interface Account {
  instance: string
  name: string
  username: string | null
  canWrite: boolean
  method: "oauth" | "token"
}

export interface OAuthSession extends TokenSet {
  kind?: "oauth"
  instance: string
  clientId: string
  endpoints: Endpoints
  account: Account
}

export interface TokenSession {
  kind: "token"
  instance: string
  accessToken: string
  account: Account
}

export type Session = OAuthSession | TokenSession

export interface SessionStorage {
  get(): Promise<Session | null>
  set(session: Session | null): Promise<void>
}

export interface SessionDeps {
  clientName: string
  storage: SessionStorage
  fetch: typeof fetch

  redirectUri: string | (() => Promise<string>)

  authorize(url: string): Promise<string>
  now?: () => number
}

const messages = {
  signInFirst: "Sign in to Sniptide first.",
  connectionEnded: "Your Sniptide connection ended. Sign in again.",
  tokenStopped: "Your API token stopped working. Sign in again.",
}

export class SignedOutError extends Error {
  code = "signed_out"
  constructor(message = messages.signInFirst) {
    super(message)
    this.name = "SignedOutError"
  }
}

const RENEW_MARGIN_MS = 60_000
const PERMANENT_RENEW_ERRORS = new Set([
  "invalid_grant",
  "invalid_client",
  "unauthorized_client",
  "access_denied",
])

export function createSessions(deps: SessionDeps) {
  const now = deps.now ?? Date.now
  let renewing: Promise<Session> | null = null

  async function renew(session: OAuthSession): Promise<Session> {
    renewing ??= (async () => {
      try {
        const tokens = await refreshTokens(deps.fetch, session.endpoints, session, now())
        const next = { ...session, ...tokens }
        const stored = await deps.storage.get()
        if (!stored) throw new SignedOutError(messages.connectionEnded)
        if (stored.kind === "token" || stored.refreshToken !== session.refreshToken) return stored
        await deps.storage.set(next)
        return next
      } catch (error) {
        if (!(error instanceof OAuthError) || !PERMANENT_RENEW_ERRORS.has(error.code)) throw error

        const stored = await deps.storage.get()
        if (stored && (stored.kind === "token" || stored.refreshToken !== session.refreshToken))
          return stored
        await deps.storage.set(null)
        throw new SignedOutError(messages.connectionEnded)
      } finally {
        renewing = null
      }
    })()
    return renewing
  }

  async function current(): Promise<Session> {
    const session = await deps.storage.get()
    if (!session) throw new SignedOutError()
    if (session.kind === "token") return session
    return session.expiresAt - now() < RENEW_MARGIN_MS ? renew(session) : session
  }

  const client = (session: Pick<Session, "accessToken" | "instance">) =>
    new SniptideClient(session.accessToken, session.instance, deps.fetch)

  async function accountOf(
    instance: string,
    accessToken: string,
    method: Account["method"],
  ): Promise<Account> {
    const me = await client({ instance, accessToken }).me()
    return {
      instance,
      name: me.user.name,
      username: me.user.username,
      canWrite: me.scopes.includes("write"),
      method,
    }
  }

  async function replace(next: Session | null) {
    const previous = await deps.storage.get()
    await deps.storage.set(next)
    if (previous && previous.kind !== "token")
      await revoke(deps.fetch, previous.endpoints, previous.clientId, previous.refreshToken)
  }

  return {
    async account() {
      return (await deps.storage.get())?.account ?? null
    },

    async run<T>(call: (client: SniptideClient) => Promise<T>): Promise<T> {
      const session = await current()
      try {
        return await call(client(session))
      } catch (error) {
        if (!(error instanceof SniptideError) || error.status !== 401) throw error
        const stored = await deps.storage.get()
        if (!stored) throw new SignedOutError()
        if (stored.kind === "token") {
          if (stored.accessToken !== session.accessToken) return call(client(stored))
          await deps.storage.set(null)
          throw new SignedOutError(messages.tokenStopped)
        }

        const next = stored.accessToken === session.accessToken ? await renew(stored) : stored
        return call(client(next))
      }
    },

    async signIn(instance: string): Promise<Account> {
      const endpoints = await discover(deps.fetch, instance)
      const redirectUri =
        typeof deps.redirectUri === "string" ? deps.redirectUri : await deps.redirectUri()
      const clientId = await registerClient(deps.fetch, endpoints, {
        name: deps.clientName,
        redirectUri,
      })
      const { verifier, challenge } = await createPkce()
      const state = randomToken(16)
      const callback = await deps.authorize(
        authorizationUrl(endpoints, { clientId, redirectUri, challenge, state }),
      )
      const code = readCallback(callback, { state, instance })
      const tokens = await exchangeCode(
        deps.fetch,
        endpoints,
        { clientId, redirectUri, code, verifier },
        now(),
      )
      const account = await accountOf(instance, tokens.accessToken, "oauth")
      await replace({ kind: "oauth", ...tokens, instance, clientId, endpoints, account })
      return account
    },

    async signInWithToken(instance: string, token: string): Promise<Account> {
      const accessToken = token.trim()
      const account = await accountOf(instance, accessToken, "token")
      await replace({ kind: "token", instance, accessToken, account })
      return account
    },

    async signOut() {
      await replace(null)
    },
  }
}

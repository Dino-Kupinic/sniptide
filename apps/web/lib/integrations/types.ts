export type Failure = { ok: false; error: string; unauthorized?: boolean }

export interface OAuthCredentials {
  clientId: string
  clientSecret: string
}

export interface ImportFile {
  name: string
  size: number

  content: string | null

  rawUrl: string | null

  skipped: string | null
}

export interface ImportOwner {
  login: string
  avatarUrl: string | null
  url: string
}

export interface ImportItem {
  id: string
  owner: ImportOwner | null
  description: string | null
  files: ImportFile[]
}

export interface ImportSummary {
  id: string
  title: string
  files: number
  public: boolean
  updatedAt: string | null
}

export interface ImportSource {
  parseId(input: string): string | null
  fetch(id: string, token: string | null): Promise<{ ok: true; item: ImportItem } | Failure>

  list(
    token: string,
    page: number,
  ): Promise<{ ok: true; items: ImportSummary[]; nextPage: number | null } | Failure>

  fallbackTitle: string

  describe(item: ImportItem): string
}

export type DestinationKind = "channel" | "issue" | "page"

export interface ExportDestination {
  id: string
  name: string

  detail?: string

  private: boolean
}

export interface ExportFile {
  name: string
  language: string
  content: string
}

export interface ExportPaste {
  url: string
  title: string | null
  language: string | null
  files: ExportFile[] | null
}

export interface ExportTarget {
  kind: DestinationKind

  content?: boolean
  destinations(token: string): Promise<{ ok: true; destinations: ExportDestination[] } | Failure>
  send(token: string, destination: string, paste: ExportPaste): Promise<{ ok: true } | Failure>
}

export interface IntegrationProvider {
  id: string
  name: string
  oauth: {
    authorizeUrl: string
    tokenUrl: string
    scopes: string[]

    credentials(): OAuthCredentials | null

    callbackPath?: string

    scopeSeparator?: string

    pkce?: boolean

    tokenRequest?: "form" | "basic-json"

    authorizeParams?: Record<string, string>
  }

  account(token: string): Promise<{ id: string; name: string } | null>

  revoke?(token: string, credentials: OAuthCredentials): Promise<void>
  imports?: ImportSource
  exports?: ExportTarget
}

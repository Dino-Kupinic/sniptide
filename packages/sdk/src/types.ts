export type Visibility = "public" | "unlisted" | "private"

export interface Source {
  repository: string | null
  commit: string | null
  dirty: boolean
}

export interface CodeFile {
  name: string
  content: string
  language: string
  lines?: { start: number; end: number }
}

export type CodeFileInput = Omit<CodeFile, "language">

export interface CaptureInput {
  title: string
  files: CodeFileInput[]
  description?: string
  visibility?: Visibility
  collection?: string | null
  tags?: string[]
  source?: Source | null
}

export type UpdatePasteInput = Pick<CaptureInput, "title" | "files">

export interface Paste {
  id: string
  slug: string
  url: string
  title: string
  description: string
  visibility: Visibility
  collection: string | null
  tags: string[]
  source: Source | null
  files: CodeFile[]
  createdAt: string
  updatedAt: string
  expiresAt: string | null
}

export type PasteSummary = Omit<Paste, "files"> & { languages: string[]; bytes: number }

export interface Page<T> {
  pastes: T[]
  nextCursor: string | null
}

export interface Collection {
  slug: string
  name: string
  pasteCount: number
}

export interface ListOptions {
  q?: string
  tag?: string[]
  language?: string
  collection?: string
  limit?: number
  cursor?: string
}

export interface SettingsInput {
  visibility?: Visibility
  expiry?: "1h" | "1d" | "1w" | "1m" | "1y" | "never"
  password?: string | null
  burnAfterRead?: boolean
}

export interface Settings {
  visibility: Visibility
  expiresAt: string | null
  passwordProtected: boolean
  burnAfterRead: boolean
}

export interface User {
  id: string
  name: string
  username: string | null
}

export interface Account {
  user: User
  scopes: string[]
}

export interface Usage {
  storageBytes: number
  pasteCount: number
  fileCount: number
  collectionCount: number
  reconciledAt: string
  apiRequests: Array<{ tokenId: string; day: number; requests: number }>
}

export interface EnvVariable {
  name: string
  value: string
}

export interface EnvGroup {
  slug: string
  updatedAt: string
  // Goes up by one with every change. Pass it to env.write to refuse a stale write.
  revision: number
  variables: EnvVariable[]
}

export interface EnvGroupSummary {
  slug: string
  variables: number
  createdAt: string
  updatedAt: string
}

export interface WriteEnvGroupOptions extends RequestOptions {
  revision?: number
}

export type BatchOperation =
  | { operation: "create_paste"; key: string; body: CaptureInput }
  | { operation: "create_collection"; key: string; body: { name: string } }

export interface BatchErrorBody {
  ok: false
  error: string
  code: SniptideErrorCode
  message: string
  resolution?: string
}

export interface BatchResultItem<T = { paste: Paste } | { collection: Collection }> {
  index: number
  key: string
  status: number
  body: T | BatchErrorBody
  retryAfterSeconds?: number
}

export interface BatchResponse {
  results: BatchResultItem[]
}

export type SniptideErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "precondition_failed"
  | "payload_too_large"
  | "unprocessable_entity"
  | "too_many_requests"
  | "service_unavailable"
  | "internal_error"
  | "network_error"
  | "timeout"
  | "aborted"
  | "redirect"
  | "invalid_response"
  | (string & {})

export interface RequestOptions {
  signal?: AbortSignal
  timeoutMs?: number
  idempotencyKey?: string
}

export interface SniptideClientOptions {
  token: string
  baseUrl?: string
  timeoutMs?: number
  fetch?: typeof fetch
  maxResponseBytes?: number
  userAgent?: string
}

import type { AgentClient } from "@/lib/onboarding"

export const VISIBILITIES = ["public", "unlisted", "private"] as const
export const EXPIRIES = ["1h", "1d", "1w", "1m", "1y", "never"] as const

export type Visibility = (typeof VISIBILITIES)[number]

export const MARKDOWN_VIEWS = ["rendered", "source"] as const
export type MarkdownView = (typeof MARKDOWN_VIEWS)[number]
export type Expiry = (typeof EXPIRIES)[number]
export const ACCESSES = ["view", "edit"] as const
export type Access = (typeof ACCESSES)[number]

export interface PasteFile {
  name: string
  language: string
  content: string
}

export interface Person {
  username: string

  handle: string | null
  name: string
  initials: string

  id: string
  image: string | null
}

interface Revision {
  id: number
  message: string
  createdAt: number

  restorable: boolean
}

export interface PasteCreator {
  via: "api" | "mcp" | "cli"
  agent: AgentClient | null
}

export interface PasteSummary {
  slug: string
  title: string
  description: string

  language: string
  bytes: number
  visibility: Visibility

  password: string | null
  burnAfterRead: boolean
  allowRaw: boolean
  markdownView: MarkdownView

  encryptionKeyId: string | null
  collection: string | null

  owner: Person | null

  author: Person
  views: number
  uniqueViews: number

  agentReads: number

  createdBy: PasteCreator | null

  viewsByDay: number[]
  createdAt: number
  updatedAt: number
  expiresAt: number | null
  deletedAt: number | null

  burnedAt: number | null
}

export interface Paste extends PasteSummary {
  version: number
  files: PasteFile[]
  revisions: Revision[]
  revisionCount: number
  revisionPage: number
  revisionPageCount: number
}

export type SharedPaste = Pick<
  Paste,
  | "slug"
  | "title"
  | "files"
  | "author"
  | "updatedAt"
  | "expiresAt"
  | "views"
  | "burnAfterRead"
  | "allowRaw"
  | "markdownView"
  | "encryptionKeyId"
>

export interface Share {
  slug: string
  access: Access
  sharedAt: number
}

export interface SharePerson {
  id: string
  name: string

  handle: string
  initials: string
  image: string | null
  access: Access
  sharedAt: number
}

export interface ShareInvite {
  userId: string
  access: Access
}

export interface PasteInput {
  title: string
  description: string
  files: PasteFile[]
  visibility: Visibility

  expiry: Expiry | "keep"
  slug: string
  collection: string | null
  password: string | null
  burnAfterRead: boolean

  encryption?: { keyId: string } | null
}

export interface NavCounts {
  pastes: number
  starred: number
  shared: number
}

export interface SidebarPaste {
  expiresAt: number | null
  slug: string
  title: string

  owned: boolean
  starred: boolean
  collection: string | null
  updatedAt: number
  encryptionKeyId: string | null
}

export interface SidebarData {
  counts: NavCounts

  recent: SidebarPaste[]
  starred: SidebarPaste[]
}

export interface PasteSearchMatch {
  file: string

  line: number | null
  excerpt: string | null
}

export interface PasteSearchHit {
  slug: string
  title: string
  updatedAt: number
  match: PasteSearchMatch | null
}

export interface PasteSearchResult {
  hits: PasteSearchHit[]

  total: number
}

export const PASTE_SEARCH_LIMIT = 8
export const PASTE_SEARCH_MAX_LENGTH = 120

export const SIDEBAR_RECENT = 8
export const SIDEBAR_STARRED = 3

export interface SharingInput {
  visibility?: Visibility
  expiry?: Expiry
  password?: string | null
  burnAfterRead?: boolean
  allowRaw?: boolean
  markdownView?: MarkdownView
}

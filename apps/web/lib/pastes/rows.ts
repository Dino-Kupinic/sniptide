import "server-only"

import { formatDate, timeAgo, timeUntil } from "@/lib/format"
import type { Locale } from "@/lib/i18n/config"
import { coreTranslator } from "@/lib/i18n/core"
import { DAY, HOUR } from "@/lib/time"

import { starredSlugs, TRASH_DAYS } from "./store"
import type { Access, PasteCreator, PasteSummary, Person, Share } from "./types"

// Serializable rows for the paste tables. Labels are computed here on the server so the client
// tables receive only the fields they render.

export interface PasteRow {
  slug: string
  title: string
  language: string
  visibility: PasteSummary["visibility"]
  burnAfterRead: boolean
  // Set on an end-to-end encrypted paste; a browser holding that key copies the full link.
  encryptionKeyId: string | null
  views: number
  expiresLabel: string
  // Expiring within 48 hours: highlighted in the tables and counted on the dashboard.
  expiresSoon: boolean
  expiresAt: number | null
  updatedAt: number
  updatedLabel: string
  collection: string | null
  starred: boolean
  owner: Person | null
  canEdit: boolean
  // Set when an agent, the CLI or the API created it, so the tables can show the agent's logo.
  createdBy: PasteCreator | null
}

export interface SharedRow extends PasteRow {
  access: Access
  sharedAt: number
  sharedLabel: string
  unseen: boolean
}

export interface TrashRow {
  slug: string
  title: string
  language: string
  deletedAt: number
  deletedLabel: string
  goneLabel: string
  // Share of the 30 days still left, for the "Gone for good" bar.
  remaining: number
  goneSoon: boolean
  bytes: number
}

function expiresLabel(paste: PasteSummary, now: number, locale: Locale) {
  const t = coreTranslator(locale)
  if (paste.expiresAt !== null && paste.expiresAt <= now) return t("expired")
  if (paste.burnAfterRead) return t("afterView")
  if (!paste.expiresAt) return t("never")
  return timeUntil(paste.expiresAt, now, locale)
}

function toRow(options: {
  paste: PasteSummary
  starred: ReadonlySet<string>
  now: number
  locale: Locale
  canEdit?: boolean
}) {
  const { paste, starred, now, locale, canEdit = !paste.owner } = options
  return {
    slug: paste.slug,
    title: paste.title,
    language: paste.language,
    visibility: paste.visibility,
    burnAfterRead: paste.burnAfterRead,
    encryptionKeyId: paste.encryptionKeyId,
    views: paste.views,
    expiresLabel: expiresLabel(paste, now, locale),
    expiresSoon: Boolean(
      paste.expiresAt && paste.expiresAt > now && paste.expiresAt - now < 48 * HOUR,
    ),
    expiresAt: paste.expiresAt,
    updatedAt: paste.updatedAt,
    updatedLabel: timeAgo(paste.updatedAt, now, locale),
    // A collection belongs to the paste's owner, so a starred paste shows none.
    collection: paste.owner ? null : paste.collection,
    starred: starred.has(paste.slug),
    owner: paste.owner,
    // An encrypted paste's content is fixed.
    canEdit: canEdit && !paste.encryptionKeyId,
    createdBy: paste.createdBy,
  } satisfies PasteRow
}

// Rows for a paste list. The viewer's stars load once for the whole list.
export async function toRows(pastes: PasteSummary[], locale: Locale = "en"): Promise<PasteRow[]> {
  const starred = await starredSlugs(pastes.map((paste) => paste.slug))
  const now = Date.now()
  return pastes.map((paste) => toRow({ paste, starred, now, locale }))
}

export async function toSharedRows(
  entries: { paste: PasteSummary; share: Share & { seen: boolean } }[],
  locale: Locale = "en",
): Promise<SharedRow[]> {
  const starred = await starredSlugs(entries.map(({ paste }) => paste.slug))
  const now = Date.now()
  return entries.map(({ paste, share }) => ({
    ...toRow({ paste, starred, now, locale, canEdit: share.access === "edit" }),
    access: share.access,
    sharedAt: share.sharedAt,
    sharedLabel: timeAgo(share.sharedAt, now, locale),
    unseen: !share.seen,
  }))
}

export function toTrashRow(paste: PasteSummary, locale: Locale = "en"): TrashRow {
  const t = coreTranslator(locale)
  const now = Date.now()
  const deletedAt = paste.deletedAt ?? now
  const goneAt = deletedAt + TRASH_DAYS * DAY
  const daysLeft = Math.max(0, Math.ceil((goneAt - now) / DAY))
  const deletedToday = new Date(deletedAt).toDateString() === new Date(now).toDateString()
  const deletedDate = deletedToday ? t("today") : formatDate(deletedAt, locale)

  return {
    slug: paste.slug,
    title: paste.title,
    language: paste.language,
    deletedAt,
    deletedLabel: paste.burnedAt ? t("burnedOn", { date: deletedDate }) : deletedDate,
    goneLabel: daysLeft <= 1 ? t("tomorrow") : timeUntil(goneAt, now, locale),
    remaining: Math.min(1, Math.max(0, (goneAt - now) / (TRASH_DAYS * DAY))),
    goneSoon: daysLeft <= 1,
    bytes: paste.bytes,
  }
}

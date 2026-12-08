import "server-only"

import { allowedPaste } from "@workspace/db/moderation"

import { paste as pasteTable } from "@workspace/db/schema"
import { and, asc, desc, eq, gt, isNull, lte, ne, type SQL, sql } from "drizzle-orm"
import { type AgentActivity, agentActivity } from "@/lib/agents"
import { getSession } from "@/lib/auth"
import { listCollections } from "@/lib/collections/store"
import type { Collection } from "@/lib/collections/types"
import { DEFAULT_LAYOUT, type WidgetId } from "@/lib/dashboard/widgets"
import { getDb } from "@/lib/db"
import { listSecrets, type SecretSummary } from "@/lib/env/web-store"
import type { Locale } from "@/lib/i18n/config"
import { DAY } from "@/lib/time"
import { parsePasteListQuery } from "./list-query"
import { listPastePage } from "./lists"
import { type PasteRow, toRows } from "./rows"
import { summarizePastes } from "./store"

// Each list widget shows this many rows and links to the full page for the rest.
const WIDGET_ROWS = 5
// How far ahead the dashboard warns about an expiry, matching the expiring-paste notification.
const EXPIRING_WINDOW_MS = 2 * DAY

type DashboardSecret = Pick<SecretSummary, "id" | "slug" | "environment" | "count">

export interface DashboardData {
  // Live pastes whose links stop working within EXPIRING_WINDOW_MS.
  expiringSoon: number
  // Pastes whose expiry passed and that wait for the purge job (lib/pastes/lifecycle.ts).
  expired: number
  // The rows of each widget on the layout. A widget that isn't on it is left out.
  // Recent pastes holds at most five rows for each of its tabs.
  recent?: PasteRow[]
  starred?: PasteRow[]
  // The newest pastes an agent, the CLI or the API created.
  agentPastes?: PasteRow[]
  expiring?: PasteRow[]
  popular?: PasteRow[]
  secrets?: DashboardSecret[]
  collections?: Collection[]
  agentActivity?: AgentActivity
}

async function loadRecentRows(own: SQL | undefined, viewer: string, locale: Locale) {
  const db = getDb()
  const tabs = await Promise.all(
    [undefined, ...(["public", "unlisted", "private"] as const)].map((visibility) =>
      db
        .select()
        .from(pasteTable)
        .where(
          and(
            own,
            visibility
              ? and(eq(pasteTable.visibility, visibility), eq(pasteTable.burnAfterRead, false))
              : undefined,
          ),
        )
        .orderBy(desc(pasteTable.updatedAt), pasteTable.id)
        .limit(WIDGET_ROWS),
    ),
  )
  const records = [...new Map(tabs.flat().map((record) => [record.id, record])).values()].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id),
  )
  return toRows(await summarizePastes(records, viewer), locale)
}

async function loadOwnWidgetRows(options: {
  own: SQL | undefined
  where: SQL | undefined
  order: SQL[]
  viewer: string
  locale: Locale
}) {
  const records = await getDb()
    .select()
    .from(pasteTable)
    .where(and(options.own, options.where))
    .orderBy(...options.order, pasteTable.id)
    .limit(WIDGET_ROWS)
  return toRows(await summarizePastes(records, options.viewer), options.locale)
}

async function loadStarredRows(locale: Locale) {
  const page = await listPastePage({ mode: "starred" }, parsePasteListQuery({}))
  return toRows(page.pastes.slice(0, WIDGET_ROWS), locale)
}

async function loadDashboardSecrets(viewer: string): Promise<DashboardSecret[]> {
  return (await listSecrets(viewer))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, WIDGET_ROWS)
    .map(({ id, slug, environment, count }) => ({ id, slug, environment, count }))
}

export async function getDashboardData(
  locale: Locale = "en",
  layout: readonly WidgetId[] = DEFAULT_LAYOUT,
): Promise<DashboardData> {
  const viewer = (await getSession())?.user.id
  if (!viewer) return { expiringSoon: 0, expired: 0 }
  const now = new Date()
  const own = and(allowedPaste(), eq(pasteTable.ownerId, viewer), isNull(pasteTable.deletedAt))
  const has = (widget: WidgetId) => layout.includes(widget)
  const [
    [counts],
    [recent, starred, expiring, popular, secrets, collections, activity, agentPastes],
  ] = await Promise.all([
    getDb()
      .select({
        expiringSoon: sql<number>`count(*) filter (where ${and(gt(pasteTable.expiresAt, now), lte(pasteTable.expiresAt, new Date(now.getTime() + EXPIRING_WINDOW_MS)))})::int`,
        expired: sql<number>`count(*) filter (where ${lte(pasteTable.expiresAt, now)})::int`,
      })
      .from(pasteTable)
      .where(own),
    Promise.all([
      has("recent_pastes") ? loadRecentRows(own, viewer, locale) : undefined,
      has("starred") ? loadStarredRows(locale) : undefined,
      has("expiring")
        ? loadOwnWidgetRows({
            own,
            where: gt(pasteTable.expiresAt, now),
            order: [asc(pasteTable.expiresAt)],
            viewer,
            locale,
          })
        : undefined,
      has("popular")
        ? loadOwnWidgetRows({
            own,
            where: gt(pasteTable.views, 0),
            order: [desc(pasteTable.views), desc(pasteTable.updatedAt)],
            viewer,
            locale,
          })
        : undefined,
      has("secrets") ? loadDashboardSecrets(viewer) : undefined,
      has("collections") ? listCollections() : undefined,
      has("agent_activity") ? agentActivity(viewer) : undefined,
      has("agent_pastes")
        ? loadOwnWidgetRows({
            own,
            where: ne(pasteTable.createdVia, "web"),
            order: [desc(pasteTable.createdAt)],
            viewer,
            locale,
          })
        : undefined,
    ]),
  ])
  return {
    expiringSoon: counts?.expiringSoon ?? 0,
    expired: counts?.expired ?? 0,
    recent,
    starred,
    expiring,
    popular,
    secrets,
    collections,
    agentActivity: activity,
    agentPastes,
  }
}

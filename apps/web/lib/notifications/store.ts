import "server-only"

import { allowedParent } from "@workspace/db/moderation"
import { notification, paste, user } from "@workspace/db/schema"
import { and, desc, eq, isNull, sql } from "drizzle-orm"

import { getSession } from "@/lib/auth"
import { getDb } from "@/lib/db"
import type { Locale } from "@/lib/i18n/config"

import { describeNotification } from "./describe"
import type { NotificationFeed } from "./types"

export const NOTIFICATION_LIMIT = 20

export async function listNotifications(
  now = Date.now(),
  locale: Locale = "en",
): Promise<NotificationFeed | null> {
  const viewer = (await getSession())?.user.id
  if (!viewer) return null
  const db = getDb()
  const [rows, [counted]] = await Promise.all([
    db
      .select({
        id: notification.id,
        kind: notification.kind,
        count: notification.count,
        createdAt: notification.createdAt,
        readAt: notification.readAt,
        title: paste.title,
        slug: paste.slug,
        burnAfterRead: paste.burnAfterRead,
        expiresAt: paste.expiresAt,
        actor: user.name,
      })
      .from(notification)
      .innerJoin(paste, eq(paste.id, notification.pasteId))
      .leftJoin(user, eq(user.id, notification.actorId))
      .where(
        and(
          and(allowedParent(notification.pasteId), eq(notification.userId, viewer)),
          eq(notification.inApp, true),
        ),
      )
      .orderBy(desc(notification.createdAt), desc(notification.id))
      .limit(NOTIFICATION_LIMIT),
    db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notification)
      .where(
        and(
          and(allowedParent(notification.pasteId), eq(notification.userId, viewer)),
          eq(notification.inApp, true),
          isNull(notification.readAt),
        ),
      ),
  ])
  return {
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      createdAt: row.createdAt.getTime(),
      read: row.readAt !== null,
      ...describeNotification(
        {
          kind: row.kind,
          count: row.count,
          title: row.title,
          slug: row.slug,
          burnAfterRead: row.burnAfterRead,
          expiresAt: row.expiresAt?.getTime() ?? null,
          actor: row.actor,
        },
        now,
        locale,
      ),
    })),
    unread: counted?.unread ?? 0,
  }
}

export async function markNotificationRead(id: string) {
  const viewer = (await getSession())?.user.id
  if (!viewer) return false
  await getDb()
    .update(notification)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notification.id, id),
        and(allowedParent(notification.pasteId), eq(notification.userId, viewer)),
        eq(notification.inApp, true),
        isNull(notification.readAt),
      ),
    )
  return true
}

export async function markAllNotificationsRead() {
  const viewer = (await getSession())?.user.id
  if (!viewer) return false
  await getDb()
    .update(notification)
    .set({ readAt: new Date() })
    .where(
      and(
        and(allowedParent(notification.pasteId), eq(notification.userId, viewer)),
        eq(notification.inApp, true),
        isNull(notification.readAt),
      ),
    )
  return true
}

export async function dismissNotification(id: string) {
  const viewer = (await getSession())?.user.id
  if (!viewer) return false
  await getDb()
    .update(notification)
    .set({ inApp: false, readAt: sql`coalesce(${notification.readAt}, now())` })
    .where(
      and(eq(notification.id, id), eq(notification.userId, viewer), eq(notification.inApp, true)),
    )
  return true
}

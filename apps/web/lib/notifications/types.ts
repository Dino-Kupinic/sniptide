export const NOTIFICATION_KINDS = ["shared", "burned", "expiring", "views"] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

interface NotificationItem {
  id: string
  kind: NotificationKind
  title: string
  detail: string
  href: string
  createdAt: number
  read: boolean
}

export interface NotificationFeed {
  items: NotificationItem[]
  unread: number
}

export const NOTIFICATION_POLL_MS = 30_000

import "server-only"

import { envInteger } from "@workspace/db/config"
import { winbackEmail as winbackLog } from "@workspace/db/schema"
import { and, eq, sql } from "drizzle-orm"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import { winbackEmail } from "@/lib/email/content"
import { renderEmail } from "@/lib/email/render"
import { createMailSender } from "@/lib/mail"
import { createUnsubscribeToken } from "@/lib/notifications/unsubscribe"
import { parsePreferences } from "@/lib/preferences-schema"
import {
  DORMANT_AFTER,
  EARLY_UNTIL,
  nextWinbackStep,
  type WinbackCandidate,
  winbackMessage,
} from "./steps"

const PAGE = 200

interface Row {
  id: string
  email: string
  preferences: string | null
  created_at: number
  last_active_at: number
  sent: string[] | null
  views: number | string
  live_pastes: number | string
  next_expiry: number | null
}

// Accounts that could be due a step: young enough for the first two steps, or quiet for 30 days
// without the last one. The step itself is chosen in nextWinbackStep.
async function candidates(now: Date, after: string) {
  const ms = (value: ReturnType<typeof sql>) => sql`(extract(epoch from ${value}) * 1000)::float8`
  return getDb().execute<Row>(sql`
    with base as (
      select u.id, u.email, u.preferences, u.created_at,
        greatest(
          u.created_at,
          (select max(s.updated_at) from "session" s where s.user_id = u.id),
          (select max(p.created_at) at time zone 'UTC' from paste p where p.owner_id = u.id),
          (select to_timestamp(max(a.day)::bigint * 86400) at time zone 'UTC'
             from account_activity_day a where a.owner_id = u.id)
        ) as last_active
      from "user" u
      where u.email_verified
        and u.id > ${after}
        and u.created_at < ${new Date(now.getTime() - 2 * 86_400_000).toISOString()}::timestamptz at time zone 'UTC'
        and not exists (select 1 from winback_email w where w.user_id = u.id and w.step = 'dormant')
      order by u.id
    )
    select b.id, b.email, b.preferences,
      ${ms(sql`b.created_at`)} as created_at,
      ${ms(sql`b.last_active`)} as last_active_at,
      array(select w.step from winback_email w where w.user_id = b.id) as sent,
      coalesce(live.views, 0) as views,
      coalesce(live.pastes, 0) as live_pastes,
      ${ms(sql`live.next_expiry`)} as next_expiry
    from base b
    left join lateral (
      select sum(p.views) as views, count(*) as pastes, min(p.expires_at) as next_expiry
      from paste p
      where p.owner_id = b.id and p.deleted_at is null and p.burned_at is null
        and (p.expires_at is null or p.expires_at > ${now.toISOString()}::timestamptz)
    ) live on true
    where b.created_at > ${new Date(now.getTime() - EARLY_UNTIL).toISOString()}::timestamptz at time zone 'UTC'
       or b.last_active < ${new Date(now.getTime() - DORMANT_AFTER).toISOString()}::timestamptz at time zone 'UTC'
    order by b.id
    limit ${PAGE}
  `)
}

function candidate(row: Row): WinbackCandidate {
  return {
    createdAt: Number(row.created_at),
    lastActiveAt: Number(row.last_active_at),
    sent: row.sent ?? [],
    views: Number(row.views),
    livePastes: Number(row.live_pastes),
    nextExpiry: row.next_expiry === null ? null : Number(row.next_expiry),
  }
}

// Sends the steps that are due, at most WINBACK_EMAIL_BATCH emails per run, so the first run on an
// instance with many quiet accounts spreads its emails over several hours.
export async function deliverWinbackEmails(now = new Date()) {
  const { smtp, appUrl, legal, winback, demoMode, resourceLinks } = getConfig()
  const totals = { sent: 0, failed: 0 }
  if (!smtp || !appUrl || !winback.enabled || demoMode) return totals
  const limit = envInteger("WINBACK_EMAIL_BATCH", 50, 1, 1000)
  const replies = Boolean(winback.replyTo)
  const host = new URL(appUrl).hostname
  const sender = createMailSender(smtp)
  try {
    let after = ""
    while (totals.sent < limit) {
      const rows = await candidates(now, after)
      for (const row of rows) {
        if (totals.sent >= limit) break
        const preferences = parsePreferences(row.preferences)
        if (!preferences.reminders) continue
        const account = candidate(row)
        const step = nextWinbackStep(account, now.getTime(), { replies })
        if (!step) continue
        const message = winbackMessage(step, account, now.getTime())
        const variant = message.step === "dormant" ? message.variant : "default"
        const [claimed] = await getDb()
          .insert(winbackLog)
          .values({ userId: row.id, step, variant, sentAt: now })
          .onConflictDoNothing()
          .returning({ userId: winbackLog.userId })
        if (!claimed) continue
        const unsubscribe = new URL("/api/notifications/unsubscribe", appUrl)
        unsubscribe.searchParams.set(
          "token",
          createUnsubscribeToken(row.id, row.email, "reminders"),
        )
        try {
          const email = await renderEmail(
            winbackEmail({
              to: row.email,
              message,
              appUrl,
              docsUrl: resourceLinks.documentation,
              settingsUrl: new URL("/settings?tab=notifications", appUrl).href,
              unsubscribeUrl: unsubscribe.href,
              replies,
              operator: legal.operator,
              locale: preferences.locale,
            }),
          )
          await sender.send({
            from: smtp.from,
            to: row.email,
            ...(winback.replyTo ? { replyTo: winback.replyTo } : {}),
            ...email,
            messageId: `<winback-${step}-${row.id}@${host}>`,
            headers: {
              "List-Unsubscribe": `<${unsubscribe.href}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          })
          totals.sent++
        } catch {
          // Forget the claim, so the next run tries this step again while it is still due.
          await getDb()
            .delete(winbackLog)
            .where(and(eq(winbackLog.userId, row.id), eq(winbackLog.step, step)))
          totals.failed++
          console.warn(JSON.stringify({ event: "winback_email_delivery_failed", step }))
        }
      }
      if (rows.length < PAGE) break
      after = rows[rows.length - 1]?.id ?? after
    }
  } finally {
    sender.close()
  }
  return totals
}

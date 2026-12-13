import "server-only"

import { createHmac, randomBytes } from "node:crypto"

import { analyticsSalt, pasteEvent } from "@workspace/db/schema"
import { and, eq, gt, sql } from "drizzle-orm"
import { headers as requestHeaders } from "next/headers"

import { clientAddress } from "@/lib/client-ip"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"
import { isProductionCacheEnabled } from "@/lib/http-fast-path-shared"
import { runBestEffortWork, runMaintenanceWork } from "@/lib/request-admission"
import { DAY, MINUTE } from "@/lib/time"

import { countryOf, deviceOf, isAutomated, isHumanVisit, referrerHost } from "./hit"

export type EventKind = (typeof pasteEvent.$inferInsert)["kind"]

// A reader who hits Copy again within this long doesn't count twice, so a button held down or a
// script can't run the number up.
const COPY_WINDOW = 10 * MINUTE
const FLUSH_INTERVAL_MS = 1000
const FLUSH_BURST_SIZE = 4000
const MAX_PENDING_EVENTS = 20_000

interface QueuedEvent {
  paste_id: string
  at: string
  kind: EventKind
  visitor: string
  referrer: string | null
  country: string | null
  device: string
}

let lastIsoMs = -1
let lastIsoStr = ""

function isoTimestamp(now: number): string {
  if (now !== lastIsoMs) {
    lastIsoMs = now
    lastIsoStr = new Date(now).toISOString()
  }
  return lastIsoStr
}

interface EventBuffer {
  pending: QueuedEvent[]
  timer: ReturnType<typeof setInterval> | null
  flushing: Promise<void> | null
}

const globalSalts = globalThis as typeof globalThis & {
  __sniptideSalts?: Map<number, string>
  __sniptideEventBuffer?: EventBuffer
}
globalSalts.__sniptideEventBuffer ??= { pending: [], timer: null, flushing: null }
const eventBuffer = globalSalts.__sniptideEventBuffer

function scheduleEventFlush() {
  if (eventBuffer.timer || process.env.NODE_ENV === "test") return
  eventBuffer.timer = setInterval(() => void flushPasteEvents(), FLUSH_INTERVAL_MS)
  eventBuffer.timer.unref()
}

export async function flushPasteEvents() {
  while (eventBuffer.flushing !== null) await eventBuffer.flushing
  if (eventBuffer.pending.length === 0) return
  const batch = eventBuffer.pending.splice(0, eventBuffer.pending.length)
  eventBuffer.flushing = Promise.resolve(
    runMaintenanceWork(async () => {
      try {
        await getDb().execute(sql`
        WITH incoming AS (
          SELECT row.paste_id::uuid AS paste_id,
            row.at::timestamptz AS at,
            row.kind::event_kind AS kind,
            row.visitor,
            row.referrer,
            row.country,
            row.device
          FROM json_to_recordset(${JSON.stringify(batch)}::text::json) AS row(
            paste_id text,
            at text,
            kind text,
            visitor text,
            referrer text,
            country text,
            device text
          )
        ),
        valid AS (
          SELECT p.id FROM paste p
          WHERE p.id IN (SELECT DISTINCT paste_id FROM incoming)
        )
        INSERT INTO ${pasteEvent} (paste_id, at, kind, visitor, referrer, country, device)
        SELECT i.paste_id, i.at, i.kind, i.visitor, i.referrer, i.country, i.device
        FROM incoming i
        JOIN valid v ON v.id = i.paste_id`)
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "analytics_flush_failed",
            count: batch.length,
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      }
    }),
  ).finally(() => {
    eventBuffer.flushing = null
  })
  await eventBuffer.flushing
}

// Today's salt for hashing visitors. One row per UTC day, made by whichever instance asks first;
// each process keeps the current day's in memory. The rollup job deletes old days.
async function saltFor(day: number) {
  globalSalts.__sniptideSalts ??= new Map()
  const cache = globalSalts.__sniptideSalts
  const cached = cache.get(day)
  if (cached) return cached

  const db = getDb()
  await db
    .insert(analyticsSalt)
    .values({ day, salt: randomBytes(16).toString("hex") })
    .onConflictDoNothing()
  const [row] = await db.select().from(analyticsSalt).where(eq(analyticsSalt.day, day))
  if (!row) throw new Error("analytics salt is missing")

  cache.clear()
  cache.set(day, row.salt)
  return row.salt
}

// A stable name for "this browser at this address today" that can't be turned back into either,
// and doesn't match yesterday's. Used only to tell visitors apart within a day.
const MAX_VISITOR_CACHE = 4096
let visitorCacheSalt = ""
const visitorCache = new Map<string, string>()

function visitorFromSalt(salt: string, headers: Headers) {
  const key = `${clientAddress(headers)}\n${headers.get("user-agent") ?? ""}`
  if (salt !== visitorCacheSalt) {
    visitorCache.clear()
    visitorCacheSalt = salt
  } else {
    const cached = visitorCache.get(key)
    if (cached) return cached
  }
  const visitor = createHmac("sha256", salt).update(key).digest("hex").slice(0, 32)
  if (visitorCache.size >= MAX_VISITOR_CACHE) {
    const oldest = visitorCache.keys().next().value
    if (oldest !== undefined) visitorCache.delete(oldest)
  }
  visitorCache.set(key, visitor)
  return visitor
}

async function visitorFor(headers: Headers, now: number) {
  const salt = await saltFor(Math.floor(now / DAY))
  return visitorFromSalt(salt, headers)
}

let cachedConfigKey = ""
let cachedConfigHosts: string[] = []

function configHosts(): string[] {
  const { shareUrl, appUrl } = getConfig()
  const key = `${shareUrl ?? ""}\0${appUrl ?? ""}`
  if (key === cachedConfigKey) return cachedConfigHosts
  const hosts: string[] = []
  if (shareUrl) hosts.push(new URL(shareUrl).host)
  if (appUrl) hosts.push(new URL(appUrl).host)
  cachedConfigKey = key
  cachedConfigHosts = hosts
  return hosts
}

function ownHosts(headers: Headers) {
  const hosts = configHosts()
  const out = hosts.slice()
  const forwarded = headers.get("x-forwarded-host")
  if (forwarded) out.push(forwarded)
  const host = headers.get("host")
  if (host) out.push(host)
  return out
}

async function isDuplicateCopy(pasteId: string, visitor: string, now: number) {
  const [recent] = await getDb()
    .select({ id: pasteEvent.id })
    .from(pasteEvent)
    .where(
      and(
        eq(pasteEvent.pasteId, pasteId),
        eq(pasteEvent.kind, "copy"),
        eq(pasteEvent.visitor, visitor),
        gt(pasteEvent.at, new Date(now - COPY_WINDOW)),
      ),
    )
    .limit(1)
  return Boolean(recent)
}

async function persistPasteEvent(entry: {
  pasteId: string
  at: Date
  kind: EventKind
  visitor: string
  referrer: string | null
  country: string | null
  device: "desktop" | "mobile" | "cli"
}) {
  if (entry.kind !== "copy" && isProductionCacheEnabled()) {
    if (eventBuffer.pending.length < MAX_PENDING_EVENTS) {
      eventBuffer.pending.push({
        paste_id: entry.pasteId,
        at: isoTimestamp(entry.at.getTime()),
        kind: entry.kind,
        visitor: entry.visitor,
        referrer: entry.referrer,
        country: entry.country,
        device: entry.device,
      })
      scheduleEventFlush()
      if (eventBuffer.pending.length >= FLUSH_BURST_SIZE && eventBuffer.flushing === null) {
        void flushPasteEvents()
      }
    }
    return
  }
  await getDb().insert(pasteEvent).values(entry)
}

async function recordEventOnce(
  pasteId: string,
  kind: EventKind,
  headers: Headers | undefined,
  now: number,
) {
  const request = headers ?? (await requestHeaders())
  if (kind === "view" ? !isHumanVisit(request) : isAutomated(request)) return
  const visitor = await visitorFor(request, now)
  if (kind === "copy" && (await isDuplicateCopy(pasteId, visitor, now))) return
  await persistPasteEvent({
    pasteId,
    at: new Date(now),
    kind,
    visitor,
    referrer: kind === "view" ? referrerHost(request.get("referer"), ownHosts(request)) : null,
    country: kind === "view" ? countryOf(request) : null,
    device: deviceOf(request),
  })
}

function tryRecordBufferedEventSync(
  pasteId: string,
  kind: EventKind,
  headers: Headers,
  now: number,
): boolean {
  if (kind === "copy" || process.env.NODE_ENV === "test") return false
  const salt = globalSalts.__sniptideSalts?.get(Math.floor(now / DAY))
  if (!salt) return false
  if (eventBuffer.pending.length < MAX_PENDING_EVENTS) {
    eventBuffer.pending.push({
      paste_id: pasteId,
      at: isoTimestamp(now),
      kind,
      visitor: visitorFromSalt(salt, headers),
      referrer: kind === "view" ? referrerHost(headers.get("referer"), ownHosts(headers)) : null,
      country: kind === "view" ? countryOf(headers) : null,
      device: deviceOf(headers),
    })
    scheduleEventFlush()
    if (eventBuffer.pending.length >= FLUSH_BURST_SIZE && eventBuffer.flushing === null) {
      void flushPasteEvents()
    }
  }
  return true
}

export async function recordPasteEvent(
  pasteId: string,
  kind: EventKind,
  headers?: Headers,
  now = Date.now(),
) {
  if (headers) {
    if (kind === "view" ? !isHumanVisit(headers) : isAutomated(headers)) return
    // Fast synchronous path when today's salt is already cached in memory, avoiding per-request
    // AsyncLocalStorage and Promise overhead on high-volume raw and share reads.
    if (tryRecordBufferedEventSync(pasteId, kind, headers, now)) return
  }
  return runBestEffortWork(async () => {
    try {
      await recordEventOnce(pasteId, kind, headers, now)
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "analytics_record_failed",
          kind,
          error: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  })
}

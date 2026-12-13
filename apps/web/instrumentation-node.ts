import path from "node:path"

import { migrateDb } from "@workspace/db/migrate"

import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"

// Brings the Postgres database up to the latest migration, so a deploy never serves code that's
// ahead of its schema. In the Docker image the migrations are copied to MIGRATIONS_DIR; in the
// repo they sit in packages/db.
export async function migrateOnStartup() {
  // Reading the config here makes a bad setting stop the server at startup.
  const folder =
    getConfig().migrationsDir ?? path.join(process.cwd(), "../../packages/db/migrations")
  const report = await migrateDb(getDb(), folder)
  const { markServerReady } = await import("@/lib/http-fast-path")
  markServerReady()
  console.info(JSON.stringify({ event: "migrations", applied: report.applied }))
  // An older image started against a database a newer one migrated (a rollback, or a replica from
  // the previous release restarting mid-deploy). It runs, but its code predates the schema.
  if (report.ahead.length)
    console.warn(
      JSON.stringify({
        event: "migrations_ahead",
        ahead: report.ahead,
        message:
          "The database is newer than this version of Sniptide. Upgrade the image, or restore a backup taken before the newer version ran.",
      }),
    )
}

// Checks the client-IP settings, so a bad CLIENT_IP_SOURCE stops the server here, and starts
// recording each request's TCP peer for the "direct" source and the fallbacks.
export async function setUpClientIp() {
  // Load startup hooks in parallel and install fast-path innermost so incoming requests run:
  // peerAddress -> telemetry -> requestAdmission -> responseFastPath -> Next.js.
  const [
    { installResponseFastPath },
    { installRequestAdmission },
    { startTelemetry },
    { clientIpConfig, recordPeerAddresses },
  ] = await Promise.all([
    import("@/lib/http-fast-path"),
    import("@/lib/request-admission"),
    import("@/lib/telemetry"),
    import("@/lib/client-ip"),
  ])
  installResponseFastPath()
  installRequestAdmission()
  startTelemetry()
  clientIpConfig()
  recordPeerAddresses()
  installShutdownFlush()
}

const shutdownGlobals = globalThis as typeof globalThis & {
  __sniptideShutdownHookInstalled?: boolean
  __sniptideShutdownFlushPromise?: Promise<void>
}

// Flushes all in-process buffered telemetry/counters (paste events, buffered fast-path visits,
// token API usage/rate limits, and public rate-limit counters) before process termination so a
// graceful stop/restart does not drop up to 1 second of buffered writes.
export async function flushBufferedOnShutdown(timeoutMs = 3_000): Promise<void> {
  const work = (async () => {
    const [
      { flushPasteEvents },
      { drainVisits },
      { flushMeter },
      { flushRateLimitCache },
      { runMaintenanceWork },
    ] = await Promise.all([
      import("@/lib/pastes/events"),
      import("@/lib/pastes/visits"),
      import("@/lib/api/meter"),
      import("@/lib/rate-limit"),
      import("@/lib/request-admission"),
    ])
    await Promise.allSettled([
      flushPasteEvents(),
      runMaintenanceWork(() => drainVisits()),
      flushMeter(),
      flushRateLimitCache(),
    ])
  })()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      work,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
        timer.unref()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function installShutdownFlush() {
  if (process.env.NODE_ENV !== "production") return
  if (shutdownGlobals.__sniptideShutdownHookInstalled) return
  shutdownGlobals.__sniptideShutdownHookInstalled = true

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    const existing = process.listeners(signal)
    process.removeAllListeners(signal)
    process.on(signal, () => {
      shutdownGlobals.__sniptideShutdownFlushPromise ??= flushBufferedOnShutdown()
      void shutdownGlobals.__sniptideShutdownFlushPromise.finally(() => {
        if (existing.length > 0) {
          for (const listener of existing) {
            Reflect.apply(listener, process, [signal])
          }
        } else {
          process.exit(signal === "SIGINT" ? 130 : 143)
        }
      })
    })
  }
}

export async function startBackgroundJobs() {
  const [
    { registerAdmissionPressure, runMaintenanceWork },
    { drainVisits, scheduleVisitDrain, visitQueuePressure },
  ] = await Promise.all([import("@/lib/request-admission"), import("@/lib/pastes/visits")])
  registerAdmissionPressure("visits", visitQueuePressure)
  // Start background maintenance slightly after boot so initial probes and first traffic are
  // never starved by cold-start job module loading and scans.
  const bootTimer = setTimeout(() => {
    void (async () => {
      try {
        const [{ configureActivityTracking }, { startAuthRevocationListener }] = await Promise.all([
          import("@/lib/instance-activity"),
          import("@/lib/live/changes"),
        ])
        await Promise.allSettled([configureActivityTracking(), startAuthRevocationListener()])
        await runMaintenanceWork(async () => {
          await scheduleVisitDrain(async () => await runMaintenanceWork(() => drainVisits()))
          const { scheduleMaintenanceJobs } = await import("@/lib/jobs")
          scheduleMaintenanceJobs()
          if (getConfig().demoMode) {
            const { scheduleDemoReset } = await import("@/lib/demo/reset")
            scheduleDemoReset()
          }
        })
      } catch (error) {
        console.error(
          JSON.stringify({
            event: "background_jobs_startup_failed",
            error: error instanceof Error ? error.message : String(error),
          }),
        )
      }
    })()
  }, 250)
  bootTimer.unref()
}

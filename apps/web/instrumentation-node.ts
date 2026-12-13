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
        const { configureActivityTracking } = await import("@/lib/instance-activity")
        await configureActivityTracking()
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

import "server-only"

import { getConfig } from "@/lib/config"
import { captureServerError } from "@/lib/error-tracking"
import { runMaintenanceWork } from "@/lib/request-admission"
import { HOUR, MINUTE } from "@/lib/time"

import { createJobRunner, type JobOutcome } from "./jobs/runner"

// Job implementations are loaded lazily so optional subsystems (email rendering, SMTP, automated
// moderation) stay out of startup time and idle memory when disabled.
const definitions = {
  telemetry: {
    intervalMs: HOUR,
    enabled: () => getConfig().instanceTelemetry.enabled,
    run: () =>
      runMaintenanceWork(async () => {
        const { sendInstanceReport } = await import("@/lib/instance-telemetry")
        return sendInstanceReport(getConfig())
      }),
  },
  purge: {
    intervalMs: HOUR,
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const [{ purgeStaleData }, { notifyExpiringPastes }] = await Promise.all([
          import("@/lib/pastes/purge"),
          import("@/lib/notifications/expiring"),
        ])
        let purged: Awaited<ReturnType<typeof purgeStaleData>> = null
        let failed = false
        try {
          purged = await purgeStaleData()
        } catch (error) {
          failed = true
          await captureServerError(error, { source: "job", job: "purge" })
        }
        try {
          await notifyExpiringPastes()
        } catch (error) {
          failed = true
          await captureServerError(error, { source: "job", job: "expiring" })
        }
        return failed ? "failed" : purged === null ? "contended" : "completed"
      }),
  },
  analytics: {
    intervalMs: 15 * MINUTE,
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const { rollUpAnalytics } = await import("@/lib/pastes/rollup")
        return (await rollUpAnalytics()) === null ? "contended" : "completed"
      }),
  },
  usage: {
    intervalMs: MINUTE,
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const { reconcileUsageBatch } = await import("@/lib/account/usage")
        await reconcileUsageBatch()
        return "completed"
      }),
  },
  // Automated screening of public and unlisted pastes (lib/moderation). Runs only when a
  // moderation provider key is set.
  moderation: {
    intervalMs: MINUTE / 2,
    enabled: () => Boolean(getConfig().moderation),
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const { runScreening } = await import("@/lib/moderation/queue")
        const totals = await runScreening()
        return totals && (totals.retry || totals.failed) ? "failed" : "completed"
      }),
  },
  email: {
    intervalMs: MINUTE,
    enabled: () => Boolean(getConfig().smtp && getConfig().appUrl),
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const { deliverNotificationEmails } = await import("@/lib/notifications/email")
        const totals = await deliverNotificationEmails()
        return totals.retried || totals.failed ? "failed" : "completed"
      }),
  },
  // Win-back reminders to accounts that went quiet (lib/winback). On by default on the cloud
  // edition, otherwise only with WINBACK_EMAIL=true.
  winback: {
    intervalMs: HOUR,
    enabled: () => {
      const config = getConfig()
      return Boolean(config.smtp && config.appUrl && config.winback.enabled && !config.demoMode)
    },
    run: () =>
      runMaintenanceWork(async (): Promise<JobOutcome> => {
        const { deliverWinbackEmails } = await import("@/lib/winback/deliver")
        const totals = await deliverWinbackEmails()
        return totals.failed ? "failed" : "completed"
      }),
  },
}

export type JobName = keyof typeof definitions
const state = globalThis as typeof globalThis & { __sniptideJobRunner?: ReturnType<typeof runner> }
function runner() {
  return createJobRunner(definitions, {
    report: (report) => console.info(JSON.stringify({ event: "maintenance_job", ...report })),
    onError: (job, error) => captureServerError(error, { source: "job", job }),
  })
}
function jobs() {
  state.__sniptideJobRunner ??= runner()
  return state.__sniptideJobRunner
}

export function isJobName(name: string): name is JobName {
  return Object.hasOwn(definitions, name)
}
export function runJob(name: JobName) {
  return jobs().run(name)
}
export function jobStatus() {
  return { scope: "process", resetsOnRestart: true, jobs: jobs().snapshot() }
}
export function scheduleMaintenanceJobs() {
  jobs().start()
}
export function stopMaintenanceJobs() {
  return jobs().stop()
}

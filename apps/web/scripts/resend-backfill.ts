import { createDb } from "@workspace/db"
import { createResendClient, pacedFetch } from "@workspace/email/resend"

import { backfillSegment } from "../lib/broadcasts/backfill"

const dryRun = process.argv.includes("--dry-run")
const env = process.env

function required(name: string) {
  const value = env[name]
  if (!value) {
    console.error(`Set ${name} to run the Resend backfill.`)
    process.exit(1)
  }
  return value
}

const topicValues = [env.RESEND_TOPIC_UPDATES, env.RESEND_TOPIC_SURVEYS, env.RESEND_TOPIC_GUIDES]
if (topicValues.some(Boolean) && !topicValues.every(Boolean)) {
  console.error("Set RESEND_TOPIC_UPDATES, RESEND_TOPIC_SURVEYS and RESEND_TOPIC_GUIDES together.")
  process.exit(1)
}
const [update, survey, guide] = topicValues
const topicIds = update && survey && guide ? { update, survey, guide } : undefined

const db = createDb(required("DATABASE_URL"))
const resend = createResendClient(
  { apiKey: required("RESEND_API_KEY"), segmentId: required("RESEND_SEGMENT_ID") },
  pacedFetch(),
)

try {
  const report = await backfillSegment({ db, resend, topicIds, dryRun })
  const verb = dryRun ? "would be" : "were"
  console.log(dryRun ? "Dry run: nothing was written." : "Backfill finished.")
  console.log(`Subscribed accounts: ${report.subscriptions}`)
  console.log(`Waiting for a verified address: ${report.unverified}`)
  console.log(`Contacts that ${verb} created in the segment: ${report.created}`)
  console.log(`Known contacts that ${verb} added to the segment: ${report.added}`)
  console.log(`Already in the segment: ${report.present}`)
  console.log(
    `Unsubscribed through Resend, whose subscription ${dryRun ? "would be" : "was"} removed: ${report.unsubscribed}`,
  )
  console.log(`Failed: ${report.failed}`)
  if (!topicIds) console.log("No RESEND_TOPIC_* set, so new contacts got no topics.")
  process.exitCode = report.failed ? 1 : 0
} finally {
  await db.$client.end()
}

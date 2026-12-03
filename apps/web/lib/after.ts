import "server-only"

import { after } from "next/server"

// Schedules non-critical follow-up work (like analytics or change notifications) after the
// response finishes in Next.js, falling back to awaiting inline outside a Next request scope
// (such as direct function calls in tests).
export async function runAfter(work: () => Promise<unknown> | unknown): Promise<void> {
  if (process.env.NODE_ENV === "test") {
    await work()
    return
  }
  try {
    after(async () => {
      try {
        await work()
      } catch {
        // Callers own error logging; an unhandled rejection in after() should never crash.
      }
    })
    return
  } catch {
    await work()
  }
}

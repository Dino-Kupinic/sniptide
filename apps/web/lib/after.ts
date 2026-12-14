import "server-only"

import { after } from "next/server"

export async function runAfter(work: () => Promise<unknown> | unknown): Promise<void> {
  if (process.env.NODE_ENV === "test") {
    await work()
    return
  }
  try {
    after(async () => {
      try {
        await work()
      } catch {}
    })
    return
  } catch {
    await work()
  }
}

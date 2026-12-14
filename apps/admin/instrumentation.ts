export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production") {
    const { scheduleDigest } = await import("./instrumentation-node")
    scheduleDigest()
  }
}

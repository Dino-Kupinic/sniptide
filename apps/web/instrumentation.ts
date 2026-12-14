import type { Instrumentation } from "next"

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { migrateOnStartup, setUpClientIp, startBackgroundJobs } =
      await import("./instrumentation-node")
    await setUpClientIp()
    await migrateOnStartup()
    await startBackgroundJobs()
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  console.error(
    JSON.stringify({ event: "request_error", route: context.routePath, type: context.routeType }),
  )

  if (process.env.NEXT_RUNTIME !== "nodejs") return
  const header = (name: string) => {
    const value = request.headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  const { captureServerError } = await import("@/lib/error-tracking")
  await captureServerError(error, {
    source: "request",
    route: context.routePath,
    routeType: context.routeType,
    method: request.method,
    host: (header("x-forwarded-host") ?? header("host"))
      ?.split(",")[0]
      ?.trim()
      .replace(/:\d+$/, ""),
  })
}

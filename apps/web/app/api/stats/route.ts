import { getSession } from "@/lib/auth"
import { parseRange } from "@/lib/pastes/analytics"
import { getAnalyticsReport } from "@/lib/pastes/analytics-report"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const headers = { "cache-control": "private, no-store" }
  if (!(await getSession())) {
    return Response.json(
      { ok: false, error: "Sign in to see analytics." },
      { status: 401, headers },
    )
  }

  const params = new URL(request.url).searchParams
  const report = await getAnalyticsReport({
    range: parseRange(params.get("range") ?? undefined),
    paste: params.get("paste") ?? undefined,
    collection: params.get("collection") ?? undefined,
  })
  return Response.json(report, { headers })
}

import { isAnalyticsHost, uiHost } from "@/lib/analytics-proxy"
import { getConfig } from "@/lib/config"
import { countryOf } from "@/lib/pastes/hit"

export function GET(request: Request) {
  const analytics = getConfig().analytics
  const hostname = new URL(request.url).hostname
  if (!analytics || !isAnalyticsHost(hostname)) return new Response(null, { status: 204 })
  return Response.json(
    { key: analytics.key, uiHost: uiHost(analytics.host), country: countryOf(request.headers) },
    { headers: { "cache-control": "private, max-age=300" } },
  )
}

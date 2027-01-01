import { slugFromRoute } from "@/lib/pastes/links"
import { recordBeaconView } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

const MAX_BODY = 4096

export async function POST(request: Request, { params }: RouteContext<"/[slug]/view">) {
  const headers = { "cache-control": "private, no-store" }
  const retryAfter = await retryAfterSeconds(request, "view")
  if (retryAfter) {
    return new Response(null, {
      status: 429,
      headers: { ...headers, "retry-after": String(retryAfter) },
    })
  }

  const visit = new Headers(request.headers)
  visit.delete("referer")
  const referrer = await beaconReferrer(request)
  if (referrer) {
    try {
      visit.set("referer", referrer)
    } catch {}
  }

  await recordBeaconView(slugFromRoute((await params).slug), visit)
  return new Response(null, { status: 204, headers })
}

async function beaconReferrer(request: Request) {
  try {
    const text = await request.text()
    if (text.length > MAX_BODY) return null
    const { referrer } = JSON.parse(text) as { referrer?: unknown }
    return typeof referrer === "string" && referrer.length <= 2048 ? referrer : null
  } catch {
    return null
  }
}

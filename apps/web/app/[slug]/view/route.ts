import { slugFromRoute } from "@/lib/pastes/links"
import { recordBeaconView } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

const MAX_BODY = 4096

// The share page reports a visit here when a CDN may have served it from its cache
// (components/paste/view-beacon.tsx). Like the copy beacon it answers 204 whatever happened, so
// it can't be used to probe whether a paste exists, and a visitor sending far more visits than a
// person makes is told to wait.
export async function POST(request: Request, { params }: RouteContext<"/[slug]/view">) {
  const headers = { "cache-control": "private, no-store" }
  const retryAfter = await retryAfterSeconds(request, "view")
  if (retryAfter) {
    return new Response(null, {
      status: 429,
      headers: { ...headers, "retry-after": String(retryAfter) },
    })
  }

  // The visit's referrer is the one the page saw; the beacon's own Referer is the page itself.
  const visit = new Headers(request.headers)
  visit.delete("referer")
  const referrer = await beaconReferrer(request)
  if (referrer) visit.set("referer", referrer)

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

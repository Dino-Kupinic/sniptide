import { slugFromRoute } from "@/lib/pastes/links"
import { recordCopy } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

export async function POST(request: Request, { params }: RouteContext<"/[slug]/copy">) {
  const headers = { "cache-control": "private, no-store" }
  const retryAfter = await retryAfterSeconds(request, "copy")
  if (retryAfter) {
    return new Response(null, {
      status: 429,
      headers: { ...headers, "retry-after": String(retryAfter) },
    })
  }

  await recordCopy(slugFromRoute((await params).slug))
  return new Response(null, { status: 204, headers })
}

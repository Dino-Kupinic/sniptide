import { failure, json, withToken } from "@/lib/api/http"
import { meterReads } from "@/lib/api/meter"
import { collectionCaptures } from "@/lib/api/pastes"
import { earliestExpiry, markApiResponseCacheable } from "@/lib/http-fast-path-shared"

// A collection's pastes in full, oldest first, a page at a time. `sniptide pull collection:<slug>`.
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/v1/collections/[slug]/pastes">,
) {
  const { slug } = await params
  return withToken(request, "read", async ({ userId }) => {
    const cursor = new URL(request.url).searchParams.get("cursor")
    const page = slug.length <= 40 ? await collectionCaptures(userId, slug, cursor) : null
    if (!page) return failure(404, "No collection with that name.")
    const ids = page.pastes.map((paste) => paste.id)
    meterReads(ids)
    markApiResponseCacheable({
      ownerId: userId,
      earliestExpiresAt: earliestExpiry(page.pastes.map((p) => p.expiresAt)),
      readPasteIds: ids,
    })
    return json(page)
  })
}

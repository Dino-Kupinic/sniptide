import { pastePreviewImage } from "@/components/paste/preview-image"
import { getConfig } from "@/lib/config"
import { CDN_CACHE_HEADER, cdnCacheHeaders } from "@/lib/edge-cache"
import { slugFromRoute } from "@/lib/pastes/links"
import { readPublicPreview } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: RouteContext<"/[slug]/preview">) {
  const retryAfter = await retryAfterSeconds(request, "preview")
  if (retryAfter) {
    return new Response(null, {
      status: 429,
      headers: {
        "cache-control": "no-store",
        [CDN_CACHE_HEADER]: "no-store",
        "retry-after": String(retryAfter),
      },
    })
  }

  const preview = await readPublicPreview(slugFromRoute((await params).slug))
  if (!preview) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  // The image ignores sessions and cookies, so a CDN may keep it for every visitor. Writes to the
  // paste purge it (lib/edge-cache-purge.ts).
  const image = await pastePreviewImage(preview)
  for (const [name, value] of Object.entries(cdnCacheHeaders(getConfig().edgeCache.ttl)))
    image.headers.set(name, value)
  return image
}

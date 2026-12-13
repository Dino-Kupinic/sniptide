import { createHash } from "node:crypto"

import { pastePreviewImage } from "@/components/paste/preview-image"
import { getConfig } from "@/lib/config"
import { CDN_CACHE_HEADER, cdnCacheHeaders } from "@/lib/edge-cache"
import { etagMatches } from "@/lib/http-fast-path-shared"
import { slugFromRoute } from "@/lib/pastes/links"
import { getCachedPreview, setCachedPreview } from "@/lib/pastes/read-cache"
import { readPublicPreview } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

export const dynamic = "force-dynamic"

function previewHeaders(etag: string): Headers {
  const headers = new Headers({
    "content-type": "image/png",
    "cache-control": "no-store",
    etag,
  })
  for (const [name, value] of Object.entries(cdnCacheHeaders(getConfig().edgeCache.ttl))) {
    headers.set(name, value)
  }
  return headers
}

const MAX_PREVIEW_INFLIGHT = 64
const previewInFlight = new Map<string, Promise<{ png: Uint8Array; etag: string } | null>>()

async function renderAndCachePreview(
  slug: string,
): Promise<{ png: Uint8Array; etag: string } | null> {
  const existing = previewInFlight.get(slug)
  if (existing) return existing
  const work = (async () => {
    const preview = await readPublicPreview(slug)
    if (!preview) return null
    const image = await pastePreviewImage(preview)
    const png = new Uint8Array(await image.arrayBuffer())
    const etag = `W/"p-${createHash("sha256").update(png).digest("base64url").slice(0, 16)}"`
    setCachedPreview(slug, png, etag)
    return { png, etag }
  })()
  if (previewInFlight.size < MAX_PREVIEW_INFLIGHT) previewInFlight.set(slug, work)
  try {
    return await work
  } finally {
    previewInFlight.delete(slug)
  }
}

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

  const slug = slugFromRoute((await params).slug)
  const cached = getCachedPreview(slug)
  if (cached) {
    const headers = previewHeaders(cached.etag)
    if (etagMatches(request.headers.get("if-none-match") ?? undefined, cached.etag)) {
      return new Response(null, { status: 304, headers })
    }
    return new Response(Buffer.from(cached.png), { status: 200, headers })
  }

  // The image ignores sessions and cookies, so a CDN may keep it for every visitor. Writes to the
  // paste purge it (lib/edge-cache-purge.ts). Concurrent misses coalesce into one render per slug.
  const rendered = await renderAndCachePreview(slug)
  if (!rendered)
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } })
  const headers = previewHeaders(rendered.etag)
  if (etagMatches(request.headers.get("if-none-match") ?? undefined, rendered.etag)) {
    return new Response(null, { status: 304, headers })
  }
  return new Response(Buffer.from(rendered.png), { status: 200, headers })
}

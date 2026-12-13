import { broadcastImage } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { getDb } from "@/lib/db"

// Images in emails written in the admin app (apps/admin). Mail clients load them from the
// recipient's device, so they are public. The id is random and the file never changes, so the
// response is cacheable for a year by browsers, mail proxies and the CDN.
const FILE = /^([A-Za-z0-9_-]{22})-\d{1,5}x\d{1,5}\.(png|jpg|gif)$/
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif" }

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const match = FILE.exec((await params).file)
  if (!match?.[1]) return new Response(null, { status: 404 })

  const [image] = await getDb()
    .select({ contentType: broadcastImage.contentType, bytes: broadcastImage.bytes })
    .from(broadcastImage)
    .where(eq(broadcastImage.id, match[1]))
  // The extension has to match the stored type, so one image has one address.
  if (!image || TYPES[match[2] ?? ""] !== image.contentType)
    return new Response(null, { status: 404 })

  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "content-type": image.contentType,
      "content-length": String(image.bytes.byteLength),
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      // Webmail shows the image from its own origin.
      "cross-origin-resource-policy": "cross-origin",
      "content-security-policy": "default-src 'none'",
    },
  })
}

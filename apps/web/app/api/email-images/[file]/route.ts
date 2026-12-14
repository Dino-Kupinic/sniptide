import { broadcastImage } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { getDb } from "@/lib/db"

const FILE = /^([A-Za-z0-9_-]{22})-\d{1,5}x\d{1,5}\.(png|jpg|gif)$/
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif" }

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const match = FILE.exec((await params).file)
  if (!match?.[1]) return new Response(null, { status: 404 })

  const [image] = await getDb()
    .select({ contentType: broadcastImage.contentType, bytes: broadcastImage.bytes })
    .from(broadcastImage)
    .where(eq(broadcastImage.id, match[1]))

  if (!image || TYPES[match[2] ?? ""] !== image.contentType)
    return new Response(null, { status: 404 })

  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "content-type": image.contentType,
      "content-length": String(image.bytes.byteLength),
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",

      "cross-origin-resource-policy": "cross-origin",
      "content-security-policy": "default-src 'none'",
    },
  })
}

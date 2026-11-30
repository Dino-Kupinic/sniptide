import { randomBytes } from "node:crypto"
import { broadcast, broadcastImage } from "@workspace/db/schema"
import { eq } from "drizzle-orm"
import { getConfig } from "./config"
import { getDb } from "./db"

// Images for emails: the editor uploads a file, the admin app stores it in the shared database and
// the Sniptide app serves it at a public https address that every mail client can load.

// Mail clients render PNG, JPEG and GIF everywhere. WebP, AVIF and SVG fail in Outlook and some
// webmail, so the editor converts those before uploading.
export const IMAGE_TYPES = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
} as const
export type ImageType = keyof typeof IMAGE_TYPES

// Large enough for a sharp full-width screenshot, small enough to keep an email quick to open.
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_SIDE = 10_000

export type ImageInfo = { type: ImageType; width: number; height: number }

// Reads the type and size from the file's own bytes, so a renamed file or a wrong content type
// from the browser can't store something mail clients won't show.
export function imageInfo(bytes: Uint8Array): ImageInfo | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const valid = (info: ImageInfo) =>
    info.width > 0 && info.height > 0 && info.width <= MAX_SIDE && info.height <= MAX_SIDE
      ? info
      : null

  // PNG: the signature, then the IHDR chunk with the width and height.
  if (
    bytes.length >= 24 &&
    view.getUint32(0) === 0x89504e47 &&
    view.getUint32(4) === 0x0d0a1a0a &&
    view.getUint32(12) === 0x49484452
  ) {
    return valid({ type: "image/png", width: view.getUint32(16), height: view.getUint32(20) })
  }

  // GIF: "GIF87a" or "GIF89a", then the logical screen size in little-endian.
  if (bytes.length >= 10 && /^GIF8[79]a$/.test(String.fromCharCode(...bytes.subarray(0, 6)))) {
    return valid({
      type: "image/gif",
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
    })
  }

  // JPEG: walk the markers to the first start-of-frame, which holds the size.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null
      const marker = bytes[offset + 1] ?? 0
      if (marker === 0xff) {
        offset += 1
        continue
      }
      const length = view.getUint16(offset + 2)
      const startOfFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
      if (startOfFrame) {
        return valid({
          type: "image/jpeg",
          height: view.getUint16(offset + 5),
          width: view.getUint16(offset + 7),
        })
      }
      offset += 2 + length
    }
  }
  return null
}

// The public address carries the size, so the email can give the image a width attribute without
// a database lookup. Outlook on Windows ignores max-width and needs that attribute.
export function publicImageUrl(
  appUrl: string,
  image: { id: string; contentType: string; width: number; height: number },
) {
  const ext = IMAGE_TYPES[image.contentType as ImageType] ?? "png"
  return new URL(`/api/email-images/${image.id}-${image.width}x${image.height}.${ext}`, appUrl).href
}

export type UploadError = "notFound" | "alreadySent" | "tooLarge" | "unsupported"

export type UploadResult =
  | { ok: true; url: string; width: number; height: number }
  | { ok: false; error: UploadError }

// Stores an image for a draft. A sent broadcast is a record of what went out, so it takes no new
// images.
export async function storeImage(broadcastId: string, bytes: Uint8Array): Promise<UploadResult> {
  if (bytes.byteLength > MAX_IMAGE_BYTES) return { ok: false, error: "tooLarge" }
  const info = imageInfo(bytes)
  if (!info) return { ok: false, error: "unsupported" }

  const db = getDb()
  const [row] = await db
    .select({ sentAt: broadcast.sentAt })
    .from(broadcast)
    .where(eq(broadcast.id, broadcastId))
  if (!row) return { ok: false, error: "notFound" }
  if (row.sentAt) return { ok: false, error: "alreadySent" }

  const image = {
    id: randomBytes(16).toString("base64url"),
    broadcastId,
    contentType: info.type,
    width: info.width,
    height: info.height,
  }
  await db.insert(broadcastImage).values({ ...image, bytes: Buffer.from(bytes) })

  return {
    ok: true,
    url: publicImageUrl(getConfig().appUrl, image),
    width: info.width,
    height: info.height,
  }
}

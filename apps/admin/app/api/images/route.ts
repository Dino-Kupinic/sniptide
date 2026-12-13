import { cookies } from "next/headers"

import { getConfig } from "@/lib/config"
import { MAX_IMAGE_BYTES, storeImage } from "@/lib/images"
import { SESSION_COOKIE, validSession } from "@/lib/session"

// The editor posts one image as multipart form data with the draft's id. The proxy already turns
// away requests without a session, and this checks again so the upload stays protected if the
// proxy's matcher changes.
export async function POST(request: Request) {
  const store = await cookies()
  if (!validSession(store.get(SESSION_COOKIE)?.value, getConfig().password))
    return Response.json({ ok: false, error: "signedOut" }, { status: 401 })

  // Checked before reading the body, so an oversized upload isn't buffered.
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (declared > MAX_IMAGE_BYTES + 64 * 1024)
    return Response.json({ ok: false, error: "tooLarge" }, { status: 413 })

  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  const broadcastId = form?.get("broadcastId")
  if (!(file instanceof File) || typeof broadcastId !== "string")
    return Response.json({ ok: false, error: "unsupported" }, { status: 400 })

  const result = await storeImage(broadcastId, new Uint8Array(await file.arrayBuffer()))
  if (result.ok) return Response.json(result, { status: 201 })
  const status = { notFound: 404, alreadySent: 409, tooLarge: 413, unsupported: 415 }[result.error]
  return Response.json(result, { status })
}

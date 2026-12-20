import { highlightFiles } from "@/lib/highlight/highlight"
import { slugFromRoute } from "@/lib/pastes/links"
import { revealSharedPaste } from "@/lib/pastes/store"
import { retryAfterSeconds } from "@/lib/public-limits"

export async function POST(request: Request, { params }: RouteContext<"/[slug]/reveal">) {
  const headers = { "cache-control": "private, no-store" }

  const retryAfter = await retryAfterSeconds(request, "reveal")
  if (retryAfter) {
    return Response.json(
      { ok: false, error: "Too many requests. Try again in a minute." },
      { status: 429, headers: { ...headers, "retry-after": String(retryAfter) } },
    )
  }

  const slug = slugFromRoute((await params).slug)
  const read = await revealSharedPaste(slug)

  if (read.status === "locked")
    return Response.json({ ok: false, error: "Unlock the paste first." }, { status: 401, headers })
  if (read.status !== "ok")
    return Response.json(
      { ok: false, error: "This paste is gone. Someone already read it." },
      { status: 404, headers },
    )

  const { paste } = read

  const plain = paste.files.map(({ name, language, content }) => ({ name, language, content }))
  const files = paste.encryptionKeyId ? plain : await highlightFiles(plain)
  return Response.json(
    {
      ok: true,
      title: paste.title,
      files,
      author: {
        id: paste.author.id,
        username: paste.author.username,
        handle: paste.author.handle,
        image: paste.author.image,
      },
      updatedAt: paste.updatedAt,
      expiresAt: paste.expiresAt,
      views: paste.views,
      markdownView: paste.markdownView,

      burned: paste.burnAfterRead,
      encryptionKeyId: paste.encryptionKeyId,
    },
    { headers },
  )
}

import { json, readJson, requestOrigin, withToken } from "@/lib/api/http"
import { parseIdempotencyKey } from "@/lib/api/idempotency"
import { createCapture, listCaptures, parseListQuery } from "@/lib/api/pastes"
import { earliestExpiry, markApiResponseCacheable } from "@/lib/http-fast-path-shared"
import { PASTE_REQUEST_BYTES } from "@/lib/request-body"

export const dynamic = "force-dynamic"

// The token owner's pastes: GET lists and searches them, POST captures new code.
export async function GET(request: Request) {
  return withToken(request, "read", async ({ userId }) => {
    const query = parseListQuery(new URL(request.url).searchParams)
    const result = await listCaptures(userId, query, request.headers)
    markApiResponseCacheable({
      ownerId: userId,
      earliestExpiresAt: earliestExpiry(result.pastes.map((p) => p.expiresAt)),
      readPasteIds: [],
    })
    return json(result)
  })
}

export async function POST(request: Request) {
  return withToken(request, "write", async (owner) => {
    const { userId, tokenId } = owner
    // Room for a full-size paste plus its JSON escaping and metadata.
    const body = await readJson(request, PASTE_REQUEST_BYTES)
    const key = parseIdempotencyKey(request.headers.get("idempotency-key"))
    return json(
      {
        paste: await createCapture(
          userId,
          body,
          key ? { tokenId, key, route: "/api/v1/pastes", body } : undefined,
          { ...requestOrigin(request, owner), headers: request.headers },
        ),
      },
      201,
    )
  })
}

import { searchOwnPastes } from "@/lib/pastes/store"
import { PASTE_SEARCH_LIMIT } from "@/lib/pastes/types"

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const result = await searchOwnPastes(params.get("q") ?? "", PASTE_SEARCH_LIMIT)
  return Response.json(result, { headers: { "cache-control": "private, no-store" } })
}

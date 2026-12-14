import { handleMcpRequest } from "@sniptide/mcp/http"

import { failure, withToken } from "@/lib/api/http"
import { mcpBackend } from "@/lib/api/mcp"

export const runtime = "nodejs"

export async function POST(request: Request) {
  const origin = request.headers.get("origin")
  const expectedOrigin = process.env.BETTER_AUTH_URL
    ? new URL(process.env.BETTER_AUTH_URL).origin
    : new URL(request.url).origin
  return withToken(request, "read", async (owner) => {
    if (origin && origin !== expectedOrigin) return failure(403, "This origin isn't allowed.")
    return handleMcpRequest(request, mcpBackend(owner))
  })
}

export async function GET(request: Request) {
  return withToken(
    request,
    "read",
    async () =>
      new Response(null, {
        status: 405,
        headers: { allow: "POST", "cache-control": "private, no-store" },
      }),
  )
}

export async function DELETE(request: Request) {
  return GET(request)
}

import { handleSlackEvent } from "@/lib/integrations/slack-unfurl"

export const dynamic = "force-dynamic"

export async function POST(
  request: Request,
  { params }: RouteContext<"/api/integrations/[provider]/events">,
) {
  if ((await params).provider !== "slack") return new Response("Not found", { status: 404 })
  return handleSlackEvent(request)
}

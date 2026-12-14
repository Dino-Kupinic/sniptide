import { handleCallback } from "@/lib/integrations/callback"

export const dynamic = "force-dynamic"

export function GET(request: Request) {
  return handleCallback("github", request)
}

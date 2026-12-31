import { GET as getGlamaClaim } from "@/app/.well-known/glama.json/route"

export function GET() {
  return getGlamaClaim()
}

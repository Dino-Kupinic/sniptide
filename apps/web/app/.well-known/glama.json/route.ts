const GLAMA_CONNECTOR_CLAIM = {
  $schema: "https://glama.ai/mcp/schemas/connector.json",
  claim: "glama_claim_R_w8ilmJRXMpkA-ObOBoJSM1k7YdSrs0",
} as const

export function GET() {
  return Response.json(GLAMA_CONNECTOR_CLAIM, {
    headers: {
      "cache-control": "no-store",
    },
  })
}

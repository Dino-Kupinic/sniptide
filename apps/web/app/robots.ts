import type { MetadataRoute } from "next"

import { getConfig } from "@/lib/config"
import { hasFeature } from "@/lib/edition"

export const dynamic = "force-dynamic"

const EMAIL_PROTECTION = "/cdn-cgi/l/email-protection"

export default function robots(): MetadataRoute.Robots {
  const demo = getConfig().demoMode ? ["/demo"] : []
  if (!hasFeature("discovery"))
    return { rules: { userAgent: "*", disallow: ["/api/", "/_next/", EMAIL_PROTECTION, ...demo] } }

  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", EMAIL_PROTECTION, ...demo] },
  }
}

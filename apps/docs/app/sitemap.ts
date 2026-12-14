import type { MetadataRoute } from "next"

import lastModified from "@/lib/last-modified.json"
import { absoluteUrl } from "@/lib/site"
import { isTranslated, source } from "@/lib/source"

export default function sitemap(): MetadataRoute.Sitemap {
  const dates: Record<string, string | undefined> = lastModified
  return source
    .getLanguages()
    .flatMap(({ pages }) => pages)
    .filter(isTranslated)
    .map((page) => ({ url: absoluteUrl(page.url), lastModified: dates[page.path] }))
}

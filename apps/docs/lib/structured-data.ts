import { absoluteUrl, ogImagePath, siteName } from "@/lib/site"

interface PageInfo {
  title: string
  description?: string
  url: string
  slugs: string[]

  lang?: string
}

type Crumb = { name: string; path: string }

const organization = {
  "@type": "Organization",
  name: "Sniptide",
  url: "https://sniptide.com",
  sameAs: [
    "https://github.com/Dino-Kupinic/sniptide",
    "https://x.com/sniptide",
    "https://www.npmjs.com/org/sniptide",
    "https://www.linkedin.com/company/sniptide",
    "https://www.crunchbase.com/organization/sniptide",
    "https://alternativeto.net/software/sniptide/about/",
    "https://www.saashub.com/sniptide",
    "https://stackshare.io/sniptide",
    "https://www.libhunt.com/r/sniptide",
    "https://openhub.net/p/sniptide",
    "https://sourceforge.net/software/product/Sniptide/",
    "https://slashdot.org/software/p/Sniptide/",
    "https://devhunt.org/tool/sniptide",
  ],
}

export function pageStructuredData(page: PageInfo, crumbs: Crumb[]) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        headline: page.title,
        description: page.description,
        url: absoluteUrl(page.url),
        image: absoluteUrl(ogImagePath(page.slugs)),
        inLanguage: page.lang ?? "en",
        isPartOf: { "@type": "WebSite", name: siteName, url: absoluteUrl("/") },
        publisher: organization,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: crumbs.map((crumb, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: crumb.name,
          item: absoluteUrl(crumb.path),
        })),
      },
    ],
  }
}

export function serializeJsonLd(data: unknown) {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}

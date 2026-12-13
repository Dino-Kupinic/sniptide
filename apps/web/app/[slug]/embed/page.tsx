import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import { notFound } from "next/navigation"

import { EmbedViewer } from "@/components/paste/embed-viewer"
import { highlightFilesRuns } from "@/lib/highlight/highlight"
import { markShareResponseCacheable } from "@/lib/http-fast-path-shared"
import { pickKeys } from "@/lib/i18n/messages"
import { getLanguage } from "@/lib/pastes/languages"
import { slugFromRoute } from "@/lib/pastes/links"
import { readEmbedPaste } from "@/lib/pastes/store"
import { getSiteOrigin } from "@/lib/site"

const EMBED_CLIENT_KEYS = {
  Paste: ["viewSource", "viewRendered", "copied", "copyFileContents", "openOnSniptide", "files"],
} as const

export async function generateMetadata({ params }: PageProps<"/[slug]/embed">) {
  const paste = await readEmbedPaste(slugFromRoute((await params).slug))
  return {
    title: paste ? `${paste.title} · Sniptide` : "Sniptide",
    // The paste's own page is the one to index; the embed only repeats it inside other sites.
    robots: { index: false, follow: false },
  }
}

// /<slug>/embed, the one page other sites may frame (see next.config.ts). Only public and
// unlisted pastes without a password or one-time protection open here.
export default async function Page({ params }: PageProps<"/[slug]/embed">) {
  const slug = slugFromRoute((await params).slug)
  const paste = await readEmbedPaste(slug)
  if (!paste) notFound()
  const [files, { origin }, locale, messages] = await Promise.all([
    highlightFilesRuns(paste.files),
    getSiteOrigin(),
    getLocale(),
    getMessages(),
  ])
  markShareResponseCacheable({
    slug,
    pasteId: "",
    pasteExpiresAt: paste.expiresAt,
    locale,
    edgeCached: false,
  })
  const embedFiles = files.map((file) => {
    const languageInfo = getLanguage(file.language)
    return {
      ...file,
      languageInfo: {
        name: languageInfo.name,
        icon: languageInfo.icon,
        iconLight: languageInfo.iconLight,
      },
    }
  })

  return (
    <NextIntlClientProvider locale={locale} messages={pickKeys(messages, EMBED_CLIENT_KEYS)}>
      <main>
        <h1 className="sr-only">{paste.title}</h1>
        <EmbedViewer slug={slug} url={`${origin}/${slug}`} title={paste.title} files={embedFiles} />
      </main>
    </NextIntlClientProvider>
  )
}

import { NextIntlClientProvider } from "next-intl"
import { getLocale, getMessages, getTranslations } from "next-intl/server"
import { notFound, redirect } from "next/navigation"

import { CodeBlock } from "@/components/paste/code-block"
import { MarkdownBlock } from "@/components/paste/markdown-block"
import { PrintToolbar } from "@/components/paste/print-toolbar"
import { byteLength, formatBytes, formatDateTime, lineCount } from "@/lib/format"
import { highlightFilesRuns } from "@/lib/highlight/highlight"
import { pickMessages } from "@/lib/i18n/messages"
import { isMarkdownLanguage } from "@/lib/markdown/language"
import { getLanguage } from "@/lib/pastes/languages"
import { slugFromRoute } from "@/lib/pastes/links"
import { readSharedPaste } from "@/lib/pastes/store"
import { profilePath } from "@/lib/profile-path"
import { getSiteOrigin } from "@/lib/site"

export async function generateMetadata({ params }: PageProps<"/[slug]/print">) {
  const slug = slugFromRoute((await params).slug)
  const read = await readSharedPaste(slug)
  return {
    title: read.status === "ok" ? `${read.paste.title} · Sniptide` : "Sniptide",
    robots: { index: false, follow: false },
  }
}

// /<slug>/print: the paste as a document for paper or PDF, with its title, author and every file
// in full with wrapped lines. Same access as the share page, and it always renders in the light
// theme (see ThemeProvider). Printing doesn't count a view, and a one-time paste only prints for
// its owner, since anyone else would burn it here.
export default async function Page({ params }: PageProps<"/[slug]/print">) {
  const slug = slugFromRoute((await params).slug)
  const read = await readSharedPaste(slug)
  if (read.status === "missing") notFound()
  // An encrypted paste is decrypted on the share page; this server-rendered one has no key.
  if (read.status !== "ok" || read.paste.encryptionKeyId) redirect(`/${slug}`)

  const [t, locale, messages, files, { host }] = await Promise.all([
    getTranslations("Core"),
    getLocale(),
    getMessages(),
    highlightFilesRuns(read.paste.files),
    getSiteOrigin(),
  ])
  const { paste } = read

  return (
    <NextIntlClientProvider locale={locale} messages={pickMessages(messages, ["Core", "Paste"])}>
      <main className="mx-auto flex w-full max-w-[800px] flex-col gap-6 px-4 py-8 print:max-w-none print:p-0">
        <PrintToolbar backHref={`/${slug}`} />
        <header className="flex flex-col gap-2">
          <h1 className="font-heading text-[30px] leading-9 font-bold tracking-[-0.02em]">
            {paste.title}
          </h1>
          <p className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            {paste.author.handle ? (
              <a href={profilePath(paste.author.handle)} className="text-foreground">
                @{paste.author.username}
              </a>
            ) : (
              <span className="text-foreground">@{paste.author.username}</span>
            )}
            <span>{t("edited", { time: formatDateTime(paste.updatedAt, locale) })}</span>
            <span className="font-mono">
              {host}/{paste.slug}
            </span>
          </p>
        </header>
        {files.map((file) => (
          <section key={file.name} className="flex flex-col gap-2">
            <h2 className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="font-mono font-medium">{file.name}</span>
              <span className="text-muted-foreground">
                {getLanguage(file.language).name} ·{" "}
                {t("lineSize", {
                  count: lineCount(file.content),
                  size: formatBytes(byteLength(file.content), locale),
                })}
              </span>
            </h2>
            {isMarkdownLanguage(file.language) ? (
              <MarkdownBlock
                content={file.content}
                codeHighlights={file.markdownCode}
                className="rounded-lg border border-border px-5 py-4"
              />
            ) : (
              <CodeBlock
                content={file.content}
                runs={file.runs}
                wrap
                className="overflow-visible rounded-lg border border-border px-4 py-3"
              />
            )}
          </section>
        ))}
      </main>
    </NextIntlClientProvider>
  )
}

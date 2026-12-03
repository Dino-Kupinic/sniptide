import { ArrowRightIcon } from "lucide-react"
import { headers } from "next/headers"
import { notFound } from "next/navigation"
import { NextIntlClientProvider, useTranslations } from "next-intl"
import { getLocale, getMessages } from "next-intl/server"
import type * as React from "react"
import { type ComponentProps, Suspense } from "react"
import { LifeField } from "@/components/auth/life-field"
import { LanguageMenu } from "@/components/language-switcher"
import { CodeBlock } from "@/components/paste/code-block"
import { FileViewer } from "@/components/paste/file-viewer"
import { GateLayout } from "@/components/paste/paste-gate"
import {
  LazyEncryptedSharedPaste,
  LazyRevealPaste,
  LazyUnlockForm,
} from "@/components/paste/share-gates"
import { SharedPasteView, sharedViewerProps } from "@/components/paste/shared-paste-view"
import { ViewBeacon } from "@/components/paste/view-beacon"
import { PublicHeader } from "@/components/public-header"
import { getConfig } from "@/lib/config"
import { EDGE_CACHE_HEADER } from "@/lib/edge-cache"
import { hasFeature } from "@/lib/edition"
import {
  type HighlightedFile,
  highlightFiles,
  highlightFilesCached,
} from "@/lib/highlight/highlight"
import { pickKeys, pickMessages } from "@/lib/i18n/messages"
import { isHumanVisit } from "@/lib/pastes/hit"
import { isNewAccount } from "@/lib/pastes/indexing"
import { getLanguage } from "@/lib/pastes/languages"
import { slugFromRoute } from "@/lib/pastes/links"
import { previewMetadata } from "@/lib/pastes/preview"
import { readSharedRoute } from "@/lib/pastes/store"
import { getAppOrigin, getSiteOrigin } from "@/lib/site"

// Only the keys read by client components on an ordinary share page (LanguageMenu, FileViewer,
// ShareActions), keeping the RSC flight payload minimal.
const SHARE_CLIENT_KEYS = {
  Core: ["language", "languageError"],
  Paste: [
    "couldnTCopyAllowClipboardAccess",
    "files",
    "viewSource",
    "viewRendered",
    "donTWrapLines",
    "wrapLines",
    "viewRaw",
    "download",
    "downloadFile",
    "print",
    "copied",
    "copy",
    "copyFileContents",
    "showFullFile",
    "fileCount",
    "raw",
  ],
} as const

async function loadShareRoute(slug: string) {
  const requestHeaders = await headers()
  // A response a CDN may cache counts its visits from the browser instead (ViewBeacon).
  const edgeCached = requestHeaders.get(EDGE_CACHE_HEADER) === "1"
  // Crawlers, link unfurlers, prefetches and scripts don't count as views.
  const visit = !edgeCached && isHumanVisit(requestHeaders)
  const { read, meta } = await readSharedRoute(slug, visit)
  return { read, meta, edgeCached }
}

export async function generateMetadata({ params }: PageProps<"/[slug]">) {
  const slug = slugFromRoute((await params).slug)
  const { meta } = await loadShareRoute(slug)
  if (!meta) return { title: "Sniptide", robots: { index: false, follow: false } }
  if (meta.kind === "preview") return previewMetadata(meta.preview, (await getSiteOrigin()).origin)

  return {
    title: `${meta.title} · Sniptide`,
    robots:
      meta.visibility === "public" && hasFeature("discovery") && !isNewAccount(meta.ownerCreatedAt)
        ? undefined
        : { index: false, follow: false },
  }
}

// Public page for a paste at sniptide.com/<slug>, from the "Share page (public)" artboards. A
// password or burn-after-read setting applies to everyone who opens the link, its owner included.
export default async function Page({ params }: PageProps<"/[slug]">) {
  const slug = slugFromRoute((await params).slug)
  const [{ read, edgeCached }, locale, messages] = await Promise.all([
    loadShareRoute(slug),
    getLocale(),
    getMessages(),
  ])
  if (read.status === "missing") notFound()

  const { signedIn } = read
  const ownerHref =
    read.status !== "ok" && read.owned ? `${getAppOrigin()}/pastes/${slug}` : undefined
  // Below the code card: the sign-up prompt for visitors, and the language on the right.
  const signUp = (
    <div className="flex flex-col items-center gap-3 lg:flex-row lg:justify-between">
      {signedIn ? null : <SignUpPrompt />}
      <LanguageMenu className="lg:-mr-3 lg:ml-auto" />
    </div>
  )

  if (read.status === "sealed") {
    return (
      <NextIntlClientProvider locale={locale} messages={pickMessages(messages, ["Core", "Paste"])}>
        <Shell signedIn={signedIn}>
          <LazyRevealPaste
            slug={slug}
            ownerHref={ownerHref}
            encryptionKeyId={read.encryptionKeyId}
            after={signUp}
          />
        </Shell>
      </NextIntlClientProvider>
    )
  }

  if (read.status === "locked") {
    return (
      <NextIntlClientProvider locale={locale} messages={pickMessages(messages, ["Core", "Paste"])}>
        <Shell signedIn={signedIn}>
          <GateLayout after={signUp}>
            <LazyUnlockForm slug={slug} ownerHref={ownerHref} />
          </GateLayout>
        </Shell>
      </NextIntlClientProvider>
    )
  }

  const { paste } = read
  const [sealedFile] = paste.files
  if (paste.encryptionKeyId && sealedFile) {
    // The server only has ciphertext: the browser decrypts it with the key from the link.
    const { files: _files, ...details } = paste
    return (
      <NextIntlClientProvider locale={locale} messages={pickMessages(messages, ["Core", "Paste"])}>
        <Shell signedIn={signedIn}>
          {edgeCached ? <ViewBeacon /> : null}
          <LazyEncryptedSharedPaste
            slug={slug}
            paste={details}
            envelope={sealedFile.content}
            keyId={paste.encryptionKeyId}
            after={signUp}
          />
        </Shell>
      </NextIntlClientProvider>
    )
  }
  const viewerProps = {
    slug,
    files: paste.files,
    rawAllowed: paste.allowRaw,
    ...sharedViewerProps(true),
  }
  const cachedFiles = highlightFilesCached(paste.files)

  return (
    <NextIntlClientProvider locale={locale} messages={pickKeys(messages, SHARE_CLIENT_KEYS)}>
      <Shell signedIn={signedIn}>
        {edgeCached ? <ViewBeacon /> : null}
        <SharedPasteView
          slug={slug}
          paste={paste}
          viewer={
            cachedFiles ? (
              renderServerViewer(viewerProps, cachedFiles)
            ) : (
              <Suspense fallback={renderServerViewer(viewerProps, paste.files)}>
                <HighlightedFileViewer {...viewerProps} />
              </Suspense>
            )
          }
          after={signUp}
        />
      </Shell>
    </NextIntlClientProvider>
  )
}

function renderServerViewer(
  props: Omit<ComponentProps<typeof FileViewer>, "files">,
  files: HighlightedFile[],
) {
  // Render highlighted <CodeBlock> elements on the server and omit `lines` from the client
  // `files` prop so syntax token arrays are not duplicated as JSON in the RSC payload.
  const clientFiles = files.map(({ lines: _lines, ...rest }) => {
    const languageInfo = getLanguage(rest.language)
    return {
      ...rest,
      languageInfo: {
        name: languageInfo.name,
        icon: languageInfo.icon,
        iconLight: languageInfo.iconLight,
      },
    }
  })
  const renderedBlocks = files.map((file) => (
    <CodeBlock key={file.name} content={file.content} highlighted={file.lines} />
  ))
  return <FileViewer {...props} files={clientFiles} renderedBlocks={renderedBlocks} />
}

function Shell({ signedIn, children }: { signedIn: boolean; children: React.ReactNode }) {
  const t = useTranslations("Abuse")
  return (
    <div className="relative isolate flex min-h-svh flex-col">
      {/* The auth screens' Game of Life as a quiet backdrop: a sparse field at a quarter of their
          speed that ignores the pointer, faint and gone well before the paste column so motion
          never pulls the eye from the text. Phones have no gutter for it. */}
      <LifeField
        density={0.09}
        fps={20}
        speed={1}
        interactive={false}
        className="fixed -z-10 opacity-15 [mask-image:linear-gradient(to_right,black,transparent_calc(50%-520px),transparent_calc(50%+520px),black)] max-lg:hidden dark:opacity-20"
      />
      <PublicHeader signedIn={signedIn} languageMenu={false} />
      <main className="mx-auto flex w-full max-w-[960px] flex-1 flex-col gap-4 px-4 pt-4 pb-6 lg:gap-6 lg:pt-12">
        {children}
      </main>
      {getConfig().abuseReportsEnabled ? (
        <footer className="flex justify-end px-4 pb-6 lg:px-10">
          <a
            href={`${getAppOrigin()}/abuse`}
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            {t("reportLink")}
          </a>
        </footer>
      ) : null}
    </div>
  )
}

// Access and existence checks finish before streaming, preserving real HTTP 404s.
// Code stays readable while its syntax tokens are prepared.
async function HighlightedFileViewer({ files, ...props }: ComponentProps<typeof FileViewer>) {
  return renderServerViewer(props, await highlightFiles(files))
}

function SignUpPrompt() {
  const t = useTranslations("Core")
  return (
    <p className="text-center text-[13px] text-muted-foreground lg:text-left">
      {t("sharedWithSniptide")}{" "}
      <a
        href={`${getAppOrigin()}/sign-up`}
        className="inline-flex items-center gap-1 font-medium text-link hover:underline"
      >
        {t("createFree")}
        <ArrowRightIcon className="size-3.5" />
      </a>
    </p>
  )
}

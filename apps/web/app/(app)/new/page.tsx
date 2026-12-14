import { getTranslations } from "next-intl/server"

import { PasteEditor } from "@/components/paste/paste-editor"
import { getPreferences, getSession, getSocialProviders, isSignUpClosed } from "@/lib/auth"
import { GUEST_CLAIM_SCOPE } from "@/lib/auth-redirect"
import { listCollections } from "@/lib/collections/store"
import { actionError, translateActionError } from "@/lib/i18n/action-errors"
import { fetchImport, importSource, importTitle, readImportFiles } from "@/lib/integrations/imports"
import { limited, limits } from "@/lib/pastes/limits"
import { suggestedVisibility } from "@/lib/pastes/smart-defaults"
import { getPaste } from "@/lib/pastes/store"
import { templateDraft } from "@/lib/pastes/templates"

export async function generateMetadata() {
  const t = await getTranslations("Core")
  return { title: `${t("new")} · Sniptide` }
}

type Draft = {
  title: string
  description: string
  files: { name: string; content: string }[]
}

async function gistDraft(
  link: string,
  names: string[],
): Promise<{ draft: Draft } | { error: string }> {
  const session = await getSession()
  const source = importSource("github")
  const id = source?.parseId(link)
  if (!session || !source || !id || names.length === 0)
    return { error: await actionError("gistUnreadable") }

  const tooOften = await limited(limits.gist(session.user.id))
  if (tooOften) return { error: await translateActionError(tooOften) }

  const result = await fetchImport("github", session.user.id, id)
  if (!result.ok) return { error: await translateActionError(result.error) }
  const read = await readImportFiles(result.item, names)
  if (!read.ok) return { error: await translateActionError(read.error) }

  return {
    draft: {
      title: importTitle(source, result.item, read.files[0]?.name),
      description: source.describe(result.item),
      files: read.files,
    },
  }
}

export default async function Page({ searchParams }: PageProps<"/new">) {
  const { from, gist, file, template, title, claim } = await searchParams
  const [copied, preferences, collections, imported, templated, session, t] = await Promise.all([
    typeof from === "string" ? getPaste(from) : null,
    getPreferences(),
    listCollections(),
    typeof gist === "string" ? gistDraft(gist, [file ?? []].flat()) : null,
    typeof template === "string" ? templateDraft(template) : null,
    getSession(),
    getTranslations("Core"),
  ])

  const source = copied?.encryptionKeyId ? null : copied
  const draft = (imported && "draft" in imported ? imported.draft : null) ?? templated
  const claiming = Boolean(session) && claim === "1"
  const guest = session
    ? undefined
    : { socialProviders: await getSocialProviders(), signUpClosed: await isSignUpClosed() }
  const files =
    draft?.files ??
    (source
      ? source.files.map(({ name, content }) => ({ name, content }))
      : [{ name: "untitled.txt", content: "" }])

  return (
    <PasteEditor
      collections={collections}
      handle={session?.user.username}

      draftScope={
        claiming
          ? GUEST_CLAIM_SCOPE
          : [
              session?.user.id ?? "guest",
              source ? `from:${source.slug}` : "",
              typeof gist === "string" ? `gist:${gist}` : "",
              templated && typeof template === "string" ? `template:${template}` : "",
            ].join(":")
      }
      guest={guest}
      claim={claiming}
      indentation={preferences.indentation}
      lineNumbers={preferences.lineNumbers}
      secretDetection={preferences.secretDetection}
      notice={imported && "error" in imported ? imported.error : undefined}
      initial={{
        title:
          draft?.title ??
          (source
            ? t("copyOf", { title: source.title })
            : typeof title === "string"
              ? title.slice(0, 200)
              : ""),
        description: draft?.description ?? source?.description ?? "",
        files,
        visibility: suggestedVisibility(files, source?.visibility ?? preferences.defaultVisibility),
        expiry: preferences.defaultExpiry,
        slug: "",

        collection: source && !source.owner ? source.collection : null,
        hasPassword: false,
        burnAfterRead: source ? false : preferences.defaultBurnAfterRead,
      }}
    />
  )
}

"use client"

import { keyIdOf, readKey, withKeyFragment } from "@sniptide/contracts/encryption"
import { Button } from "@sniptide/ui/components/button"
import { FormError } from "@sniptide/ui/components/form-error"
import { FlameIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import * as React from "react"

import { track } from "@/lib/analytics"

import { availableKey, EncryptedSharedPaste, KeyForm } from "./encrypted-paste"
import { GateLayout, PasteGate } from "./paste-gate"
import { BurnNotice, SharedPasteView, type SharedPasteViewData } from "./shared-paste-view"
import { OwnerNote } from "./unlock-form"

type RevealError = "couldnTReachTheServerTry" | "unlockFirst" | "thisPasteIsGoneSomeoneAlready"

interface Revealed {
  paste: SharedPasteViewData
  burned: boolean

  encryptionKeyId: string | null
}

export function RevealPaste({
  slug,
  ownerHref,
  encryptionKeyId = null,
  after,
}: {
  slug: string

  encryptionKeyId?: string | null

  ownerHref?: string

  after?: React.ReactNode
}) {
  const t = useTranslations("Paste")
  const [revealed, setRevealed] = React.useState<Revealed | null>(null)
  const [error, setError] = React.useState<RevealError | null>(null)
  const [pending, startTransition] = React.useTransition()

  const [hasKey, setHasKey] = React.useState<boolean | null>(encryptionKeyId ? null : true)
  React.useEffect(() => {
    if (!encryptionKeyId) return
    void availableKey(encryptionKeyId).then((key) => setHasKey(Boolean(key)))
  }, [encryptionKeyId])

  const [sealed] = revealed?.paste.files ?? []
  if (revealed?.encryptionKeyId && sealed) {
    return (
      <EncryptedSharedPaste
        slug={slug}
        gone={revealed.burned}
        paste={revealed.paste}
        envelope={sealed.content}
        keyId={revealed.encryptionKeyId}
        notice={revealed.burned ? <BurnNotice /> : null}
        after={after}
      />
    )
  }
  if (revealed) {
    return (
      <SharedPasteView
        slug={slug}
        gone={revealed.burned}
        paste={revealed.paste}
        notice={revealed.burned ? <BurnNotice /> : null}
        after={after}
      />
    )
  }

  const gone = error === "thisPasteIsGoneSomeoneAlready"
  return (
    <GateLayout after={after}>
      <PasteGate
        slug={slug}
        icon={<FlameIcon />}
        title={t("readOnce")}
        description={
          <>
            <p>{t("thisPasteBurnsAfterReadingOpening")}</p>
            {ownerHref ? <OwnerNote message={t("ownerBurnGate")} href={ownerHref} /> : null}
          </>
        }
      >
        <FormError message={error ? t(error) : null} />
        {gone || hasKey === null ? null : !hasKey && encryptionKeyId ? (
          <>
            <p className="text-sm text-muted-foreground">{t("keyNeededBeforeBurn")}</p>
            <KeyForm
              submitLabel={t("checkKey")}
              onKey={async (input) => {
                const key = readKey(input)
                if (!key || (await keyIdOf(key)) !== encryptionKeyId) return false

                window.history.replaceState(window.history.state, "", withKeyFragment("", key))
                setHasKey(true)
                return true
              }}
            />
          </>
        ) : (
          <Button
            type="button"
            size="lg"
            loading={pending}
            className="w-full"
            onClick={() =>
              startTransition(async () => {
                const response = await fetch(`/${encodeURIComponent(slug)}/reveal`, {
                  method: "POST",
                }).catch(() => null)
                if (!response) return setError("couldnTReachTheServerTry")
                const body = await response.json().catch(() => null)
                if (!response.ok || !body?.ok)
                  return setError(
                    response.status === 401 ? "unlockFirst" : "thisPasteIsGoneSomeoneAlready",
                  )
                if (body.burned) track("burn_after_read_opened")
                setRevealed({
                  encryptionKeyId: body.encryptionKeyId ?? null,
                  burned: Boolean(body.burned),
                  paste: {
                    title: body.title,
                    author: body.author,
                    files: body.files,
                    updatedAt: body.updatedAt,
                    expiresAt: body.expiresAt,
                    views: body.views,
                    burnAfterRead: true,
                    allowRaw: !body.burned,
                    markdownView: body.markdownView === "source" ? "source" : "rendered",
                  },
                })
              })
            }
          >
            {pending ? t("opening") : t("openAndBurn")}
          </Button>
        )}
      </PasteGate>
    </GateLayout>
  )
}

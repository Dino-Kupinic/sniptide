"use client"

import { Button } from "@sniptide/ui/components/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@sniptide/ui/components/dialog"
import { toast } from "@sniptide/ui/components/toast"
import { cn } from "@sniptide/ui/lib/utils"
import { EyeIcon, GlobeIcon, LinkIcon, LockIcon, ShareIcon, UsersIcon, XIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import * as React from "react"

import { UserAvatar } from "@/components/people/user-avatar"
import { useSiteOrigin } from "@/components/site-host"
import { showUndo } from "@/components/undo-toast"
import { track } from "@/lib/analytics"
import {
  invitePerson,
  removeShare,
  restoreRemovedShare,
  setShareAccess,
  type ShareResult,
} from "@/lib/pastes/actions"
import { useKeyedUrl } from "@/lib/pastes/keyring"
import type { SharePerson, Visibility } from "@/lib/pastes/types"
import type { WebhookTarget } from "@/lib/pastes/webhook-url"
import { profilePath } from "@/lib/profile-path"

import { LinkCopyContent, useCopyLink } from "./copy-button"
import { EmbedShare } from "./embed-share"
import { EncryptionNote } from "./encryption-note"
import { ExpiredNotice, usePasteExpired } from "./expiry-status"
import { IntegrationShare, type ShareDestinationProvider } from "./integration-share"
import { useNativeShare } from "./paste-actions"
import { AccessMenu, InviteField } from "./share-people"
import { ShareReach } from "./share-reach"
import { WebhookShare } from "./webhook-share"

const visibilityNote: Record<Visibility, { icon: typeof LockIcon; text: string }> = {
  private: { icon: LockIcon, text: "privateEveryoneElseGetsA404" },
  unlisted: { icon: EyeIcon, text: "unlistedAnyoneWithTheLinkCan" },
  public: { icon: GlobeIcon, text: "publicAnyoneCanFindAndOpen" },
}

// The owner's Share dialog from the Paper "Sharing" page: invite people with a Sniptide account
// by exact email or username, change what they can do, or take their access away. On phones it
// sits at the bottom of the screen like a sheet and is the page's one Share entry, so it also
// holds the link with Copy and the system share sheet.
export function ShareDialog({
  expiresAt,
  slug,
  title,
  url,
  encryptionKeyId,
  visibility,
  owner,
  people: initialPeople,
  trigger,
  webhookTargets = [],
  webhookAllowed = false,
  shareProviders = [],
  shareReveal = "link",
  embedCode,
  views,
}: {
  expiresAt: number | null
  slug: string
  title: string
  url: string
  // Set on an encrypted paste: Copy and Share hand out the link with its key.
  encryptionKeyId?: string | null
  visibility: Visibility
  owner: { id: string; name: string; handle: string; image: string | null }
  people: SharePerson[]
  trigger: "button" | "icon"
  webhookTargets?: WebhookTarget[]
  webhookAllowed?: boolean
  // Connected services such as Slack, and what they may receive of this paste.
  shareProviders?: ShareDestinationProvider[]
  shareReveal?: "details" | "link"
  // The iframe code for /<slug>/embed; without it the section says why the paste can't embed.
  embedCode?: string
  // How often the paste was opened, for the picture of who can open it.
  views?: { total: number; unique: number }
}) {
  const expired = usePasteExpired(expiresAt)
  const t = useTranslations("Paste")
  const feedbackT = useTranslations("Core")
  const [people, setPeople] = React.useState(initialPeople)
  const [error, setError] = React.useState<string | null>(null)
  const [pending, startTransition] = React.useTransition()
  const managingExpiredAccess = expired && people.length > 0

  React.useEffect(() => setPeople(initialPeople), [initialPeople])

  function apply(result: ShareResult) {
    if (result.ok) {
      setPeople(result.people)
      setError(null)
    } else {
      setError(result.error)
    }
    return result.ok
  }

  // Applies a share action's result and says how it went; a throw shows in the dialog like any error.
  async function run(action: () => Promise<ShareResult>, success?: string) {
    try {
      const ok = apply(await action())
      if (ok && success) toast.success(success)
      return ok
    } catch {
      setError(t("somethingWentWrongTryAgain"))
      return false
    }
  }

  function invite(identifier: string, access: SharePerson["access"]) {
    if (expired) return Promise.resolve(false)
    return new Promise<boolean>((resolve) =>
      startTransition(async () => {
        const ok = await run(() => invitePerson(slug, identifier, access), t("invitationSent"))
        if (ok) track("paste_shared", { access })
        resolve(ok)
      }),
    )
  }

  function change(person: SharePerson, access: SharePerson["access"]) {
    if (access === person.access || expired) return
    startTransition(async () => {
      await run(() => setShareAccess(slug, person.id, access), t("accessUpdated"))
    })
  }

  function remove(person: SharePerson) {
    startTransition(async () => {
      const ok = await run(() => removeShare(slug, person.id))
      if (ok) {
        if (expired) {
          toast.success(t("removedPerson", { name: person.name }))
          return
        }
        showUndo({
          labels: { undo: feedbackT("undo"), error: feedbackT("undoError") },
          message: t("removedPerson", { name: person.name }),
          undo: async () => {
            const result = await restoreRemovedShare(
              slug,
              person.id,
              person.access,
              person.sharedAt,
            )
            if (result.ok) apply(result)
            return result
          },
        })
      }
    })
  }

  const note = visibilityNote[visibility]

  return (
    <Dialog onOpenChange={(open) => (open ? undefined : setError(null))}>
      {trigger === "button" ? (
        <DialogTrigger
          disabled={expired && !managingExpiredAccess}
          title={expired ? t("expiredSharingHelp") : undefined}
          render={<Button variant="outline" size="lg" />}
        >
          <UsersIcon />
          {t(managingExpiredAccess ? "manageAccess" : "share")}
        </DialogTrigger>
      ) : (
        <DialogTrigger
          disabled={expired && !managingExpiredAccess}
          title={expired ? t("expiredSharingHelp") : undefined}
          render={
            <Button
              variant="outline"
              size="xl"
              aria-label={t(managingExpiredAccess ? "manageAccess" : "share")}
              className="w-10 shrink-0 px-0"
            />
          }
        >
          <ShareIcon />
        </DialogTrigger>
      )}
      <DialogContent
        className={cn(
          "max-h-[calc(100svh-2rem)] gap-0 overflow-y-auto p-0 lg:max-w-[880px]",
          // A bottom sheet on phones.
          "max-lg:top-auto max-lg:bottom-0 max-lg:left-0 max-lg:w-full max-lg:max-w-none max-lg:translate-x-0 max-lg:translate-y-0 max-lg:rounded-b-none max-lg:border-x-0 max-lg:border-b-0 max-lg:shadow-none max-lg:pb-[env(safe-area-inset-bottom)] max-lg:max-h-[90dvh] max-lg:overflow-y-auto",
        )}
      >
        <div className="flex flex-col gap-4 p-4 lg:p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-1">
              <DialogTitle className="truncate text-xl normal-case">{t("share")}</DialogTitle>
              <DialogDescription>{t("invitePeopleWithASniptideAccount")}</DialogDescription>
            </div>
            <DialogClose
              aria-label={t("close")}
              className="rounded-lg -mt-1 -mr-1 flex size-10 shrink-0 items-center justify-center text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 lg:size-8"
            >
              <XIcon className="size-5 lg:size-4" />
            </DialogClose>
          </div>
          <ExpiredNotice expiresAt={expiresAt} />
        </div>

        {/* Two columns on desktop: the link and the places it can go on the left, the people who
            can open the paste on the right. Phones stack them in the same order. The columns share
            their row heights through a subgrid, so the dividers under the first rows meet. */}
        <div className="grid border-t border-border lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
          <div className="flex min-w-0 flex-col lg:row-span-2 lg:grid lg:grid-rows-subgrid">
            <div className="flex flex-col gap-4 p-4 lg:p-6">
              <ShareLinkRow
                url={url}
                encryptionKeyId={encryptionKeyId}
                title={title}
                expired={expired}
              />
              {encryptionKeyId ? <EncryptionNote keyId={encryptionKeyId} /> : null}
            </div>
            <div className="flex flex-col border-t border-border [&>*:first-child]:border-t-0">
              {/* A webhook, a service such as Slack and an embed all get the link from the server,
                  which can't read the paste or its key. */}
              {encryptionKeyId ? null : (
                <>
                  <WebhookShare
                    slug={slug}
                    targets={webhookTargets}
                    allowed={webhookAllowed && !expired}
                    unavailableReason={expired ? t("expiredSharingHelp") : undefined}
                  />
                  <IntegrationShare
                    slug={slug}
                    providers={shareProviders}
                    reveal={shareReveal}
                    unavailableReason={expired ? t("expiredSharingHelp") : undefined}
                  />
                  <EmbedShare
                    code={expired ? undefined : embedCode}
                    unavailableReason={expired ? t("expiredSharingHelp") : undefined}
                  />
                </>
              )}
              {/* Fills the room the people list leaves below the link column on desktop. */}
              <ShareReach
                slug={slug}
                visibility={visibility}
                invited={people.length}
                embeddable={Boolean(embedCode) && !expired}
                views={views}
                className="border-t border-border max-lg:hidden"
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-col border-border max-lg:border-t lg:row-span-2 lg:grid lg:grid-rows-subgrid lg:border-l">
            <div className="p-4 lg:p-6">
              <InviteField
                disabled={expired}
                onInvite={invite}
                submitLabel={t("invite")}
                error={error}
                pending={pending}
              />
            </div>

            <div className="flex min-h-0 flex-col">
              <div className="flex items-center justify-between border-y border-border bg-sidebar px-4 py-2.5 text-[13px] lg:px-6">
                <span className="font-medium">{t("peopleWithAccess")}</span>
              </div>

              <ul className="flex max-h-[40svh] flex-col divide-y divide-border overflow-y-auto lg:max-h-[320px]">
                <li className="flex items-center gap-3 px-4 py-2.5 lg:px-6">
                  <UserAvatar person={owner} className="size-8" />
                  <PersonName name={t("ownerYou", { name: owner.name })} handle={owner.handle} />
                  <span className="text-[13px] text-muted-foreground">{t("owner")}</span>
                </li>
                {people.map((person) => (
                  <li key={person.id} className="flex items-center gap-3 px-4 py-2.5 lg:px-6">
                    <UserAvatar person={person} className="size-8" />
                    <PersonName name={person.name} handle={person.handle} />
                    <AccessMenu
                      value={person.access}
                      onChange={(access) => change(person, access)}
                      onRemove={() => remove(person)}
                      disabled={pending}
                      preventChange={expired}
                      label={t("accessFor", { name: person.name })}
                    />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border bg-sidebar px-4 py-3 max-lg:flex-col max-lg:items-stretch lg:px-6">
          <span className="flex items-center gap-2 text-[13px]">
            <note.icon className="size-3.5 shrink-0" />
            {t(note.text)}
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function PersonName({ name, handle }: { name: string; handle: string }) {
  const origin = useSiteOrigin()
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-sm font-medium">{name}</span>
      {/* A handle links to its profile; people without one show their email instead. */}
      {handle.startsWith("@") ? (
        <a
          href={`${origin}${profilePath(handle)}`}
          className="truncate text-xs text-muted-foreground outline-none hover:underline focus-visible:underline"
        >
          {handle}
        </a>
      ) : (
        <span className="truncate text-xs text-muted-foreground">{handle}</span>
      )}
    </span>
  )
}

// Keep the link visible; offer native sharing on phones where the browser supports it.
function ShareLinkRow({
  url,
  encryptionKeyId,
  title,
  expired,
}: {
  url: string
  encryptionKeyId?: string | null
  title: string
  expired: boolean
}) {
  const t = useTranslations("Paste")
  // The field shows the bare link; what is copied or shared carries the key.
  const keyed = useKeyedUrl(url, encryptionKeyId)
  const { state, props } = useCopyLink(keyed, () =>
    track("share_link_copied", { from: "share_dialog" }),
  )
  const { share } = useNativeShare(keyed, title, "share_dialog")
  const [canShare, setCanShare] = React.useState(false)
  React.useEffect(() => setCanShare(typeof navigator.share === "function"), [])
  return (
    <div className="flex flex-col gap-2">
      <div className="rounded-lg flex h-10 items-center gap-2 border border-border bg-sidebar pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-xs">{url}</span>
        <Button type="button" variant="inverted" size="sm" {...props} disabled={expired}>
          <LinkCopyContent state={state} label={t("copy")} icon={<LinkIcon />} />
        </Button>
      </div>
      {canShare ? (
        <Button
          type="button"
          variant="outline"
          size="xl"
          className="lg:hidden"
          onClick={share}
          disabled={expired}
        >
          <ShareIcon />
          {t("shareVia")}
        </Button>
      ) : null}
    </div>
  )
}

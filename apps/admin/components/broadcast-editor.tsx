"use client"

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@sniptide/ui/components/alert-dialog"
import { Button } from "@sniptide/ui/components/button"
import { Input } from "@sniptide/ui/components/input"
import { Label } from "@sniptide/ui/components/label"
import { Textarea } from "@sniptide/ui/components/textarea"
import { toast } from "@sniptide/ui/components/toast"
import { ImagePlusIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import {
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react"
import { BackLink } from "@/components/back-link"
import { PageHeader } from "@/components/page-header"
import {
  deleteBroadcastDraft,
  previewBroadcast,
  saveBroadcastDraft,
  sendBroadcastTest,
  sendBroadcastToSubscribers,
} from "@/lib/actions"
import type { BroadcastContent, EmailDetails } from "@/lib/compose"
import { formatDate, people } from "@/lib/format"
import { KINDS } from "@/lib/kinds"
import type { BroadcastError } from "@/lib/store"
import {
  altFromName,
  isImageFile,
  UploadError,
  type UploadFailure,
  uploadImage,
} from "@/lib/upload-image"

type SaveState = "idle" | "saving" | "saved" | "failed"

const ERRORS: Record<BroadcastError, string> = {
  notFound: "This email no longer exists.",
  alreadySent: "This email was already sent, so it can't change.",
  noSubject: "Add a subject before sending.",
  noBody: "Write the email before sending.",
  noUrl: "Add an https link to the survey before sending.",
  noOperator: "Set OPERATOR_NAME and OPERATOR_ADDRESS so the email names its sender.",
  testFailed: "Couldn't send the test email. Try again in a minute.",
  sendFailed: "Couldn't send the email. Nothing went out, so try again in a minute.",
  noSubscribers:
    "No subscribers synced to Resend yet. Run the Resend backfill, then send again. Nothing went out.",
  signedOut: "Your session ended. Sign in again and retry.",
}

const MARKDOWN_HINT =
  "Write in Markdown: ## for a heading, - for a list item and [text](https://example.com) for a link. Drop or paste an image to add it at the cursor, and replace its selected name with a short description."

const UPLOAD_ERRORS: Record<UploadFailure, string> = {
  notFound: ERRORS.notFound,
  alreadySent: ERRORS.alreadySent,
  signedOut: ERRORS.signedOut,
  tooLarge: "That image is over 5 MB. Export a smaller one and try again.",
  unsupported: "Couldn't read that image. Use a PNG, JPEG, GIF or WebP file.",
  failed: "Couldn't upload the image. Check your connection and try again.",
}

// The cover screenshot sits in a column next to the cover text, which needs this much width.
const COVER_MIN_WIDTH = 700

function uploadMessage(error: unknown) {
  return UPLOAD_ERRORS[error instanceof UploadError ? error.code : "failed"]
}

// Files from a drop or a paste, keeping only images.
function imageFiles(list: FileList | null | undefined) {
  return Array.from(list ?? []).filter(isImageFile)
}

// One labeled control with an optional hint under it.
function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

// Saving waits for a pause in typing so a draft is written about once per thought.
const SAVE_DELAY = 600

export function BroadcastEditor({
  id,
  initial,
  initialHtml,
  subscribers,
  email,
  sent,
}: {
  id: string
  initial: BroadcastContent
  initialHtml: string
  subscribers: number
  email: string
  sent: { at: string; recipients: number | null } | null
}) {
  const router = useRouter()
  const fieldId = useId()
  const [content, setContent] = useState(initial)
  const [html, setHtml] = useState(initialHtml)
  const [save, setSave] = useState<SaveState>("idle")
  const [confirmSend, setConfirmSend] = useState(false)
  const [testing, startTest] = useTransition()
  const [sending, startSend] = useTransition()
  const [deleting, startDelete] = useTransition()
  const latest = useRef(content)
  const dirty = useRef(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const bodyFiles = useRef<HTMLInputElement>(null)
  const coverFiles = useRef<HTMLInputElement>(null)
  const uploadCount = useRef(0)
  const [uploading, setUploading] = useState(0)
  const [coverUploading, setCoverUploading] = useState(false)
  const [dragging, setDragging] = useState(false)

  const readOnly = sent !== null

  useEffect(() => {
    if (!dirty.current) return
    const handle = setTimeout(async () => {
      const snapshot = latest.current
      setSave("saving")
      const [result, preview] = await Promise.all([
        saveBroadcastDraft(id, snapshot).catch(() => null),
        previewBroadcast(snapshot).catch(() => null),
      ])
      if (preview !== null) setHtml(preview)
      if (latest.current !== snapshot) return
      setSave(result?.ok ? "saved" : "failed")
      if (result?.ok) dirty.current = false
    }, SAVE_DELAY)
    return () => clearTimeout(handle)
  }, [content, id])

  function update(patch: Partial<BroadcastContent>) {
    const next = { ...latest.current, ...patch }
    latest.current = next
    dirty.current = true
    setContent(next)
  }

  function updateDetails(patch: Partial<EmailDetails>) {
    update({ details: { ...latest.current.details, ...patch } })
  }

  // Each image gets its own paragraph at the cursor, first as a placeholder that names the file,
  // then as Markdown with the public address once the upload finishes. The name is selected
  // afterwards, so typing a description replaces it as the alt text.
  async function addImages(files: File[]) {
    if (readOnly || files.length === 0) return
    const area = bodyRef.current
    let cursor = area ? area.selectionEnd : latest.current.body.length
    const pending = files.map((file) => {
      uploadCount.current += 1
      const alt = altFromName(file.name)
      const placeholder = `![Uploading ${alt}…](uploading-${uploadCount.current})`
      const body = latest.current.body
      const before = body.slice(0, cursor)
      const after = body.slice(cursor)
      const lead = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n"
      const trail = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n"
      const head = `${before}${lead}${placeholder}${trail}`
      update({ body: `${head}${after}` })
      cursor = head.length
      return { file, alt, placeholder }
    })

    setUploading((count) => count + pending.length)
    await Promise.all(
      pending.map(async ({ file, alt, placeholder }) => {
        try {
          const image = await uploadImage(id, file)
          const markdown = `![${alt}](${image.url})`
          const body = latest.current.body
          const start = body.indexOf(placeholder)
          // The writer deleted the placeholder while it uploaded, so the image isn't wanted.
          if (start === -1) return
          update({ body: body.replace(placeholder, markdown) })
          if (pending.length === 1 && area) {
            requestAnimationFrame(() => {
              area.focus()
              area.setSelectionRange(start + 2, start + 2 + alt.length)
            })
          }
        } catch (error) {
          update({ body: latest.current.body.replace(placeholder, "") })
          toast.error(uploadMessage(error))
        } finally {
          setUploading((count) => count - 1)
        }
      }),
    )
  }

  async function setCoverImage(file: File | undefined) {
    if (readOnly || !file) return
    setCoverUploading(true)
    try {
      const image = await uploadImage(id, file)
      if (image.width < COVER_MIN_WIDTH) {
        toast.error(
          `That image is ${image.width}px wide. The cover needs one at least ${COVER_MIN_WIDTH}px wide.`,
        )
        return
      }
      update({ imageUrl: image.url })
    } catch (error) {
      toast.error(uploadMessage(error))
    } finally {
      setCoverUploading(false)
    }
  }

  function pasteImages(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = imageFiles(event.clipboardData.files)
    if (files.length === 0) return
    event.preventDefault()
    void addImages(files)
  }

  function dragImages(event: DragEvent<HTMLTextAreaElement>) {
    if (readOnly || !Array.from(event.dataTransfer.types).includes("Files")) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
    setDragging(true)
  }

  function dropImages(event: DragEvent<HTMLTextAreaElement>) {
    setDragging(false)
    const files = imageFiles(event.dataTransfer.files)
    if (files.length === 0) return
    event.preventDefault()
    // Puts the cursor where the file was dropped, in browsers that can tell.
    const area = event.currentTarget
    area.focus()
    const position = (
      document as Document & { caretPositionFromPoint?: (x: number, y: number) => unknown }
    ).caretPositionFromPoint?.(event.clientX, event.clientY) as
      | { offsetNode: Node; offset: number }
      | null
      | undefined
    if (position?.offsetNode === area) area.setSelectionRange(position.offset, position.offset)
    void addImages(files)
  }

  function errorMessage(code: BroadcastError) {
    return ERRORS[code]
  }

  // Sends read the stored draft, so a pending edit is written first.
  async function flush() {
    if (!dirty.current) return true
    const result = await saveBroadcastDraft(id, latest.current).catch(() => null)
    if (!result?.ok) {
      toast.error(
        result
          ? errorMessage(result.error)
          : "Couldn't save. Your changes stay on this page, so try again.",
      )
      return false
    }
    dirty.current = false
    setSave("saved")
    return true
  }

  function sendTest() {
    startTest(async () => {
      if (!(await flush())) return
      const result = await sendBroadcastTest(id).catch(() => null)
      if (result?.ok) toast.success(`Test sent to ${email}`)
      else toast.error(errorMessage(result ? result.error : "testFailed"))
    })
  }

  function sendToSubscribers() {
    startSend(async () => {
      if (!(await flush())) return
      const result = await sendBroadcastToSubscribers(id).catch(() => null)
      setConfirmSend(false)
      if (!result?.ok) {
        toast.error(errorMessage(result ? result.error : "sendFailed"))
        return
      }
      toast.success("Email sent")
      router.refresh()
    })
  }

  function remove() {
    startDelete(async () => {
      const result = await deleteBroadcastDraft(id).catch(() => null)
      if (!result?.ok) {
        toast.error(errorMessage(result ? result.error : "notFound"))
        return
      }
      toast.success("Draft deleted")
      router.replace("/emails")
    })
  }

  const field = (name: string) => `${fieldId}-${name}`
  const sentDate = sent ? formatDate(new Date(sent.at), "long") : ""

  return (
    <div className="flex flex-col gap-6 p-4 lg:gap-8 lg:p-7">
      <div className="flex flex-col gap-3">
        <BackLink href="/emails" label="Emails" />
        <PageHeader
          title={content.subject || KINDS[content.kind].untitled}
          description={
            readOnly ? undefined : (
              <span aria-live="polite">
                {save === "saving"
                  ? "Saving…"
                  : save === "saved"
                    ? "Saved"
                    : save === "failed"
                      ? "Couldn't save. Your changes stay on this page, so try again."
                      : null}
              </span>
            )
          }
        />
      </div>

      {sent ? (
        <p className="rounded-lg border border-border bg-muted px-4 py-3 text-sm">
          {sent.recipients === null
            ? `Sent on ${sentDate}.`
            : `Sent on ${sentDate} to ${people(sent.recipients)}.`}
        </p>
      ) : null}

      <div className="grid min-w-0 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <form
          className="flex min-w-0 max-w-[560px] flex-col gap-5"
          onSubmit={(event) => event.preventDefault()}
        >
          <fieldset disabled={readOnly} className="flex flex-col gap-5">
            <p className="text-sm text-muted-foreground">{KINDS[content.kind].name}</p>
            <Field id={field("subject")} label="Subject">
              <Input
                id={field("subject")}
                value={content.subject}
                maxLength={200}
                onChange={(event) => update({ subject: event.target.value })}
              />
            </Field>
            <Field
              id={field("preview")}
              label="Preview text"
              hint="Shown next to the subject in the inbox."
            >
              <Input
                id={field("preview")}
                value={content.preview}
                maxLength={300}
                aria-describedby={field("preview-hint")}
                onChange={(event) => update({ preview: event.target.value })}
              />
            </Field>
            {content.kind === "update" ? (
              <>
                <Field id={field("label")} label="Cover label">
                  <Input
                    id={field("label")}
                    value={content.label}
                    maxLength={60}
                    onChange={(event) => update({ label: event.target.value })}
                  />
                </Field>
                <Field
                  id={field("image")}
                  label="Screenshot link"
                  hint="Upload or paste an image at least 700px wide, or enter an https link to one. Leave it empty for a cover without a screenshot."
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Input
                      id={field("image")}
                      type="url"
                      inputMode="url"
                      value={content.imageUrl ?? ""}
                      maxLength={2000}
                      placeholder="https://"
                      className="min-w-0 flex-1"
                      aria-describedby={field("image-hint")}
                      onChange={(event) => update({ imageUrl: event.target.value || null })}
                      onPaste={(event) => {
                        const [file] = imageFiles(event.clipboardData.files)
                        if (!file) return
                        event.preventDefault()
                        void setCoverImage(file)
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="lg"
                      loading={coverUploading}
                      onClick={() => coverFiles.current?.click()}
                    >
                      <ImagePlusIcon />
                      Upload
                    </Button>
                    <input
                      ref={coverFiles}
                      type="file"
                      accept="image/*"
                      hidden
                      onChange={(event) => {
                        void setCoverImage(event.target.files?.[0])
                        event.target.value = ""
                      }}
                    />
                  </div>
                </Field>
              </>
            ) : (
              <Field
                id={field("heading")}
                label={content.kind === "guide" ? "Title" : "Heading"}
                hint={
                  content.kind === "guide"
                    ? "The large title at the top. Leave it empty to use the subject."
                    : "The large title at the top of the email."
                }
              >
                <Input
                  id={field("heading")}
                  value={content.details.heading ?? ""}
                  maxLength={120}
                  aria-describedby={field("heading-hint")}
                  onChange={(event) => updateDetails({ heading: event.target.value })}
                />
              </Field>
            )}
            {content.kind === "guide" ? (
              <div className="grid gap-5 sm:grid-cols-2">
                <Field id={field("label")} label="Topic">
                  <Input
                    id={field("label")}
                    value={content.label}
                    maxLength={60}
                    onChange={(event) => update({ label: event.target.value })}
                  />
                </Field>
                <Field id={field("minutes")} label="Reading time in minutes">
                  <Input
                    id={field("minutes")}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={120}
                    value={content.details.minutes ?? ""}
                    onChange={(event) =>
                      updateDetails({ minutes: Number(event.target.value) || undefined })
                    }
                  />
                </Field>
              </div>
            ) : null}
            <Field
              id={field("body")}
              label={
                content.kind === "update"
                  ? "Update"
                  : content.kind === "guide"
                    ? "Guide"
                    : "Message"
              }
              hint={MARKDOWN_HINT}
            >
              <Textarea
                ref={bodyRef}
                id={field("body")}
                value={content.body}
                maxLength={50000}
                rows={content.kind === "survey" ? 8 : 16}
                aria-describedby={field("body-hint")}
                data-dragging={dragging || undefined}
                className={
                  content.kind === "survey"
                    ? "min-h-40 font-mono text-[13px] leading-5 data-dragging:border-primary data-dragging:bg-muted"
                    : "min-h-80 font-mono text-[13px] leading-5 data-dragging:border-primary data-dragging:bg-muted"
                }
                onChange={(event) => update({ body: event.target.value })}
                onPaste={pasteImages}
                onDragOver={dragImages}
                onDragLeave={() => setDragging(false)}
                onDrop={dropImages}
              />
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => bodyFiles.current?.click()}
                >
                  <ImagePlusIcon />
                  Add image
                </Button>
                <input
                  ref={bodyFiles}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(event) => {
                    void addImages(imageFiles(event.target.files))
                    event.target.value = ""
                  }}
                />
                {uploading > 0 ? (
                  <span role="status" className="text-[13px] text-muted-foreground">
                    {uploading === 1 ? "Uploading 1 image…" : `Uploading ${uploading} images…`}
                  </span>
                ) : null}
              </div>
            </Field>
            {content.kind === "survey" ? (
              <Field
                id={field("question")}
                label="Rating question"
                hint="Optional. Shows scores from 1 to 5 under the question. Each score opens the survey link with the score added as rating."
              >
                <Input
                  id={field("question")}
                  value={content.details.question ?? ""}
                  maxLength={200}
                  placeholder="How likely are you to recommend Sniptide?"
                  aria-describedby={field("question-hint")}
                  onChange={(event) => updateDetails({ question: event.target.value })}
                />
              </Field>
            ) : null}
            {content.kind === "update" ? null : (
              <>
                <Field
                  id={field("url")}
                  label={content.kind === "survey" ? "Survey link" : "Full guide link"}
                  hint={
                    content.kind === "survey"
                      ? "An https link to the form, such as a Tally or Typeform survey."
                      : "Optional. An https link to the full guide, shown as a button."
                  }
                >
                  <Input
                    id={field("url")}
                    type="url"
                    inputMode="url"
                    value={content.details.url ?? ""}
                    maxLength={2000}
                    placeholder="https://"
                    aria-describedby={field("url-hint")}
                    onChange={(event) => updateDetails({ url: event.target.value })}
                  />
                </Field>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field id={field("button")} label="Button label">
                    <Input
                      id={field("button")}
                      value={content.details.buttonLabel ?? ""}
                      maxLength={40}
                      onChange={(event) => updateDetails({ buttonLabel: event.target.value })}
                    />
                  </Field>
                  {content.kind === "survey" ? (
                    <Field id={field("minutes")} label="Minutes to answer">
                      <Input
                        id={field("minutes")}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={120}
                        value={content.details.minutes ?? ""}
                        onChange={(event) =>
                          updateDetails({ minutes: Number(event.target.value) || undefined })
                        }
                      />
                    </Field>
                  ) : null}
                </div>
              </>
            )}
          </fieldset>

          {readOnly ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" loading={testing} onClick={sendTest}>
                Send test
              </Button>
              <AlertDialog open={confirmSend} onOpenChange={setConfirmSend}>
                <AlertDialogTrigger render={<Button type="button" />}>
                  Send to subscribers
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Send this email?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {subscribers === 0
                      ? `No one has turned on ${KINDS[content.kind].audience} yet, so it reaches no one. You can't edit it afterwards.`
                      : `It goes right away to the ${people(subscribers)} who turned on ${KINDS[content.kind].audience}, and you can't edit it afterwards.`}
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogClose render={<Button type="button" variant="outline" size="lg" />}>
                      Cancel
                    </AlertDialogClose>
                    <Button type="button" size="lg" loading={sending} onClick={sendToSubscribers}>
                      Send now
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <AlertDialog>
                <AlertDialogTrigger
                  render={<Button type="button" variant="ghost" className="text-destructive" />}
                >
                  Delete draft
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
                  <AlertDialogDescription>The draft is deleted for good.</AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogClose render={<Button type="button" variant="outline" size="lg" />}>
                      Cancel
                    </AlertDialogClose>
                    <Button
                      type="button"
                      size="lg"
                      variant="destructive"
                      loading={deleting}
                      onClick={remove}
                    >
                      Delete draft
                    </Button>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )}
        </form>

        <section aria-label={"Email preview"} className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <iframe
            title={"Email preview"}
            srcDoc={html}
            sandbox=""
            className="rounded-lg h-[640px] w-full border border-border bg-white lg:h-[calc(100dvh-8rem)]"
          />
        </section>
      </div>
    </div>
  )
}

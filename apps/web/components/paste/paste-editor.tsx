"use client"

import {
  ENCRYPTED_FILE_NAME,
  encryptPayload,
  generateKey,
  keyIdOf,
  withKeyFragment,
} from "@sniptide/contracts/encryption"
import { Button } from "@sniptide/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sniptide/ui/components/dropdown-menu"
import { FormError } from "@sniptide/ui/components/form-error"
import { SegmentedControl } from "@sniptide/ui/components/segmented-control"
import {
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetHeader,
} from "@sniptide/ui/components/sheet"
import { Switch } from "@sniptide/ui/components/switch"
import { toast } from "@sniptide/ui/components/toast"
import { cn } from "@sniptide/ui/lib/utils"
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  EyeIcon,
  FolderIcon,
  LinkIcon,
  LockIcon,
} from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter } from "next/navigation"
import * as React from "react"

import { AutosaveStatus, ConflictBanner, DraftNotice } from "@/components/autosave-status"
import {
  GroupedCanvas,
  GroupedChevron,
  groupedPanelClass,
  groupedSettingRowClass,
} from "@/components/lists/grouped-list"
import { CodeBlock } from "@/components/paste/code-block"
import {
  CollectionSelect,
  ExpiryChips,
  expiryOptions,
  PasswordInput,
  SlugInput,
  ToggleRow,
  useSlugStatus,
  visibilityOptions,
} from "@/components/paste/editor-options"
import { type EditorFile, FileTabs } from "@/components/paste/file-tabs"
import { HighlightedTextarea } from "@/components/paste/highlighted-textarea"
import { LanguageIcon } from "@/components/paste/language-icon"
import { LanguagePicker } from "@/components/paste/language-picker"
import {
  type PanelSection,
  SidePanel,
  SidePanelProvider,
  SidePanelToggle,
} from "@/components/paste/side-panel"
import { useEditorHistory } from "@/components/paste/use-editor-history"
import { PageTopBar } from "@/components/shell/page-header"
import { ShortcutKeys } from "@/components/shortcuts/shortcut-keys"
import { useSiteHost } from "@/components/site-host"
import { showUndo } from "@/components/undo-toast"
import { track } from "@/lib/analytics"
import type { SocialProvider } from "@/lib/auth"
import { GUEST_CLAIM_SCOPE } from "@/lib/auth-redirect"
import type { Autosaver, SaveOutcome } from "@/lib/autosave/autosaver"
import { draftKey, indexedDbDrafts } from "@/lib/autosave/drafts"
import {
  type PasteBroadcast,
  useAutosave,
  useDraftBackup,
  useSaveBroadcast,
} from "@/lib/autosave/use-autosave"
import type { Collection } from "@/lib/collections/types"
import { editorEdit } from "@/lib/editor-editing"
import { editKind, type Snapshot } from "@/lib/editor-history"
import { byteLength, formatBytes, formatDateTime } from "@/lib/format"
import { editorLineCount, isLargeEditorContent } from "@/lib/highlight/editor-limits"
import { useHighlight } from "@/lib/highlight/use-highlight"
import type { Locale } from "@/lib/i18n/config"
import { isOverlayOpen } from "@/lib/keyboard"
import { isMarkdownLanguage } from "@/lib/markdown/language"

const MarkdownBlock = dynamic(() =>
  import("@/components/paste/markdown-block").then((module) => module.MarkdownBlock),
)
const GuestSignInDialog = dynamic(() =>
  import("@/components/paste/guest-sign-in").then((module) => module.GuestSignInDialog),
)

import { autosavePaste, finishEditing, savePaste, type SavePasteInput } from "@/lib/pastes/actions"
import { rememberKey } from "@/lib/pastes/keyring"
import { detectLanguage, getLanguage, renameForLanguage } from "@/lib/pastes/languages"
import { isCustomLink } from "@/lib/pastes/links"
import { passwordField, storedPasswordField } from "@/lib/pastes/password-intent"
import { suggestedFilename, suggestedTitle, suggestedVisibility } from "@/lib/pastes/smart-defaults"
import type { Expiry, Visibility } from "@/lib/pastes/types"
import { indentUnit, type Preferences } from "@/lib/preferences"
import { findSecrets } from "@/lib/secrets"
import { matchesCombo, shortcut } from "@/lib/shortcuts"

export interface EditorInitial {
  title: string
  description: string
  files: { name: string; content: string }[]
  visibility: Visibility
  expiry: Expiry | "keep"
  slug: string
  collection: string | null
  hasPassword: boolean
  burnAfterRead: boolean
  // The paste's version when the page loaded (editing only); see autosavePaste.
  version?: number
}

type EditorDraft = SavePasteInput & {
  automatic?: { title: boolean; visibility: boolean; filenames: boolean[] }
  // The end-to-end encryption switch, so a restored draft is still saved encrypted.
  encrypted?: boolean
  // In the copy a guest hands over at sign-in: the key of the draft they were writing, which is
  // removed once the paste exists.
  guestDraft?: string
}

type EditSnapshot = { input: SavePasteInput; expirySelection: number }

// What the draft on this device keeps: everything except the password, which never leaves memory.
function forDraft(value: EditorDraft): SavePasteInput {
  const { automatic: _automatic, encrypted: _encrypted, guestDraft: _guestDraft, ...paste } = value
  return { ...paste, password: value.password === null ? null : "" }
}

// Why an edit can't be saved yet, or null. Mirrors the first checks the server makes, so the
// editor says "add a title" quietly instead of showing an error while someone is mid-thought.
function unsavable(value: SavePasteInput) {
  if (!value.title.trim()) return "addATitle"
  if (value.files.some((file) => !file.name.trim())) return "everyFileNeedsAName"
  if (new Set(value.files.map((file) => file.name.trim())).size !== value.files.length) {
    return "fileNamesMustBeUnique"
  }
  if (!value.files.some((file) => file.content.trim())) return "pasteSomeCode"
  return null
}

function snapshotOf(textarea: HTMLTextAreaElement): Snapshot {
  return {
    value: textarea.value,
    selectionStart: textarea.selectionStart,
    selectionEnd: textarea.selectionEnd,
    selectionDirection: textarea.selectionDirection,
  }
}

// Whether the on-screen keyboard is up while a field has focus. The keyboard shrinks the visual
// viewport (and on some browsers the layout viewport too), so this compares the visible height
// with the tallest one seen at this width.
function useSoftKeyboard() {
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    let width = window.innerWidth
    let tallest = Math.max(window.innerHeight, viewport.height)
    function check() {
      if (!viewport) return
      if (window.innerWidth !== width) {
        width = window.innerWidth
        tallest = 0
      }
      tallest = Math.max(tallest, window.innerHeight, viewport.height)
      const field = document.activeElement
      const typing =
        field instanceof HTMLTextAreaElement ||
        (field instanceof HTMLInputElement && !["checkbox", "radio"].includes(field.type)) ||
        (field instanceof HTMLElement && field.isContentEditable)
      setOpen(typing && viewport.height < tallest - 120)
    }
    viewport.addEventListener("resize", check)
    document.addEventListener("focusin", check)
    document.addEventListener("focusout", check)
    return () => {
      viewport.removeEventListener("resize", check)
      document.removeEventListener("focusin", check)
      document.removeEventListener("focusout", check)
    }
  }, [])
  return open
}

// Grows a one-row textarea with its text, so a long title wraps instead of being cut off.
function useAutoHeight(value: string) {
  const ref = React.useRef<HTMLTextAreaElement>(null)
  React.useLayoutEffect(() => {
    const field = ref.current
    if (!field) return
    field.style.height = "auto"
    field.style.height = `${field.scrollHeight}px`
  }, [value])
  React.useEffect(() => {
    const field = ref.current
    if (!field) return
    const observer = new ResizeObserver(() => {
      field.style.height = "auto"
      field.style.height = `${field.scrollHeight}px`
    })
    observer.observe(field.parentElement ?? field)
    return () => observer.disconnect()
  }, [])
  return ref
}

let fileCounter = 0
function newFile(name: string, content = ""): EditorFile {
  fileCounter += 1
  return { id: `file-${fileCounter}`, name, content }
}

// The value and chevron at the end of a phone settings row, which open its menu.
const phoneValueClass =
  "-mr-2 flex h-10 min-w-0 items-center gap-1 rounded-lg px-2 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"

export function PasteEditor({
  initial,
  editing,
  currentExpiresAt,
  collections,
  draftScope,
  indentation = "2",
  lineNumbers = true,
  secretDetection = true,
  notice,
  sharedEdit,
  handle,
  guest,
  claim,
}: {
  initial: EditorInitial
  // Slug of the paste being edited; omitted for a new paste.
  editing?: string
  // Human label for the current expiry when editing ("Oct 12, 09:24").
  currentExpiresAt?: number | null
  collections: Collection[]
  // Whose drafts these are (the signed-in account, plus what the page started from), so accounts
  // sharing a browser and different starting points don't mix.
  draftScope: string
  // From the viewer's Settings: what Tab inserts, whether lines are numbered, and whether to warn
  // about pasted secrets.
  indentation?: Preferences["indentation"]
  lineNumbers?: boolean
  secretDetection?: boolean
  // Shown like a save error when the page couldn't prefill the editor (a gist that can't be read).
  notice?: string
  // Editing a paste someone shared with the viewer: only its title, description and files are
  // theirs to change, so the sharing options stay hidden.
  sharedEdit?: boolean
  // The viewer's username, the namespace of their custom links (<host>/@<handle>/<name>). Null
  // until they pick one in Settings.
  handle?: string | null
  // A visitor without a session: the paste stays a draft on this device, and the primary action
  // opens sign-in instead of creating it. Custom links and collections need an account.
  guest?: { socialProviders: SocialProvider[]; signUpClosed: boolean }
  // Just signed in from the guest editor: the draft handed over at sign-in is restored and created
  // at once (draftScope is GUEST_CLAIM_SCOPE).
  claim?: boolean
}) {
  const t = useTranslations("Paste")
  const feedbackT = useTranslations("Core")
  const locale: Locale = useLocale()
  const host = useSiteHost()
  const router = useRouter()
  const [title, setTitle] = React.useState(initial.title)
  const [description, setDescription] = React.useState(initial.description)
  const [files, setFiles] = React.useState<EditorFile[]>(() =>
    initial.files.map((file) => newFile(file.name, file.content)),
  )
  const latestFiles = React.useRef(files)
  latestFiles.current = files
  const automatic = React.useRef({
    title: !editing && !initial.title,
    visibility: !editing,
    filenames: new Set(
      !editing
        ? files
            .filter((file) => !file.content && /^untitled(?:-\d+)?\.txt$/.test(file.name))
            .map((file) => file.id)
        : [],
    ),
  })
  const [initialAutomatic] = React.useState(() => ({
    title: automatic.current.title,
    visibility: automatic.current.visibility,
    filenames: files.map((file) => automatic.current.filenames.has(file.id)),
  }))
  const [activeId, setActiveId] = React.useState(() => files[0]?.id ?? "")
  const [preview, setPreview] = React.useState(false)
  const [visibility, setVisibility] = React.useState(initial.visibility)
  const [{ expiry, selection }, setExpiryChoice] = React.useState({
    expiry: initial.expiry,
    selection: 0,
  })
  function setExpiry(next: Expiry | "keep") {
    setExpiryChoice((current) => ({ expiry: next, selection: current.selection + 1 }))
  }
  const expirySelection = editing && expiry !== "keep" ? selection : 0
  const [slug, setSlug] = React.useState(initial.slug)
  const [collection, setCollection] = React.useState(initial.collection)
  const [passwordOn, setPasswordOn] = React.useState(initial.hasPassword)
  const [password, setPassword] = React.useState("")
  const [burnAfterRead, setBurnAfterRead] = React.useState(initial.burnAfterRead)
  // New pastes only: the files are encrypted in this browser when the paste is created.
  const [encrypted, setEncrypted] = React.useState(false)
  const encryptedRef = React.useRef(encrypted)
  encryptedRef.current = encrypted
  const [cursor, setCursor] = React.useState({ line: 1, column: 1 })
  const [error, setError] = React.useState<string | null>(notice ?? null)
  const [pending, startTransition] = React.useTransition()
  const [settingsOpen, setSettingsOpen] = React.useState(false)
  const [signInOpen, setSignInOpen] = React.useState(false)
  // True while the sign-in options are open over a handed-over draft, when leaving for sign-in
  // loses nothing.
  const handedOver = React.useRef(false)
  // Set when a claimed draft has been restored and should be created without another press.
  const [autoSubmit, setAutoSubmit] = React.useState(false)
  const [languageOpen, setLanguageOpen] = React.useState(false)
  const keyboardUp = useSoftKeyboard()
  const titleRef = useAutoHeight(title)
  const formRef = React.useRef<HTMLFormElement>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const exitOnTab = React.useRef(false)
  const filePanelId = React.useId()
  React.useEffect(() => {
    exitOnTab.current = false
  }, [activeId])
  // Where the caret goes once the next render has put new text in the textarea (Undo, Redo, Tab).
  const pendingSelection = React.useRef<Pick<
    Snapshot,
    "selectionStart" | "selectionEnd" | "selectionDirection"
  > | null>(null)
  const removalToasts = React.useRef(new Set<number>())
  const history = useEditorHistory()
  const formId = React.useId()
  // Editing a paste saves it as you go, so the fields below are split in two. What the person is
  // typing lives in the state above. A custom link and a password only count once they finish
  // typing (leave the field or press Enter), because saving "ab" on the way to "abc" would change
  // the paste's public link or lock it behind a half-typed password.
  const [committedSlug, setCommittedSlug] = React.useState(initial.slug)
  const [committedPassword, setCommittedPassword] = React.useState("")
  // What the server has: the link the page is at, whether a password is set, and when it expires.
  const [savedSlug, setSavedSlug] = React.useState(editing ?? "")
  const [hasPassword, setHasPassword] = React.useState(initial.hasPassword)
  const [savedExpiresAt, setSavedExpiresAt] = React.useState(currentExpiresAt)
  const savedExpirySelection = React.useRef(0)
  const expiryLabel =
    savedExpiresAt === undefined
      ? undefined
      : savedExpiresAt === null
        ? t("neverExpires")
        : t("expiresAt", { date: formatDateTime(savedExpiresAt, locale) })
  const versionRef = React.useRef(initial.version ?? 0)
  const slugStatus = useSlugStatus(slug, editing ? savedSlug : undefined)

  const active = files.find((file) => file.id === activeId) ?? files[0]
  const language = detectLanguage(active?.name ?? "")
  const [fileSizes] = React.useState(() => new WeakMap<EditorFile, number>())
  const totalBytes = React.useMemo(
    () =>
      files.reduce((size, file) => {
        let bytes = fileSizes.get(file)
        if (bytes === undefined) {
          bytes = byteLength(file.content)
          fileSizes.set(file, bytes)
        }
        return size + bytes
      }, 0),
    [files, fileSizes],
  )
  const content = active?.content ?? ""
  const lineCount = React.useMemo(() => editorLineCount(content), [content])
  const plainEditor = isLargeEditorContent(content, lineCount)
  const lines = useHighlight(active?.content ?? "", active?.name ?? "")
  // The code view drops one trailing newline; the textarea shows it as an empty last line.
  const previewLines = active?.content.endsWith("\n") ? lines?.slice(0, -1) : lines
  const secret = React.useMemo(
    () => (secretDetection ? findSecrets(files) : null),
    [files, secretDetection],
  )

  // The paste as the server would store it. Editing sends this after every pause in typing.
  const slugForSave = !editing
    ? slug
    : committedSlug === slug && slugStatus === "ok" && isCustomLink(slug, handle)
      ? slug
      : savedSlug
  const passwordForSave = !passwordOn
    ? null
    : !editing
      ? password
      : // Switched on but not set yet: the paste isn't protected until a password is typed.
        committedPassword
        ? passwordField({ kind: "set", password: committedPassword })
        : storedPasswordField(hasPassword)
  const value = React.useMemo<SavePasteInput>(
    () => ({
      title,
      description,
      files: files.map(({ name, content }) => ({ name, content })),
      visibility,
      expiry,
      slug: slugForSave,
      collection,
      password: passwordForSave,
      burnAfterRead,
    }),
    [
      title,
      description,
      files,
      visibility,
      expiry,
      slugForSave,
      collection,
      passwordForSave,
      burnAfterRead,
    ],
  )
  const [initialValue] = React.useState<SavePasteInput>(() => ({
    title: initial.title,
    description: initial.description,
    files: initial.files.map(({ name, content }) => ({ name, content })),
    visibility: initial.visibility,
    expiry: initial.expiry,
    slug: initial.slug,
    collection: initial.collection,
    password: storedPasswordField(initial.hasPassword),
    burnAfterRead: initial.burnAfterRead,
  }))
  const snapshot = React.useMemo<EditSnapshot>(
    () => ({ input: value, expirySelection }),
    [value, expirySelection],
  )

  // The newest version another tab or device saved, once we know about it.
  const conflictRef = React.useRef<PasteBroadcast | null>(null)
  const savedSlugRef = React.useRef(editing ?? "")
  const autosaverRef = React.useRef<Autosaver<EditSnapshot> | null>(null)
  const [changedElsewhere, setChangedElsewhere] = React.useState(false)
  const draftId = draftKey(draftScope, editing)
  const broadcast = useSaveBroadcast(draftId, (message) => {
    if (message.version === versionRef.current) return
    conflictRef.current = message
    if (autosaverRef.current?.hasUnsavedChanges()) autosaverRef.current.markConflict()
    else setChangedElsewhere(true)
  })

  async function saveEdit(sent: EditSnapshot): Promise<SaveOutcome<EditSnapshot>> {
    // A relative expiry applies once. The selection identifies the action even if the slider
    // moves away and back to the same duration while a save is in flight.
    const expiry =
      sent.expirySelection === savedExpirySelection.current ? "keep" : sent.input.expiry
    const result = await autosavePaste(
      savedSlugRef.current,
      { ...sent.input, expiry },
      versionRef.current,
    )
    if (!result.ok) {
      if ("conflict" in result) {
        conflictRef.current = { slug: result.slug, version: result.version }
        return { ok: false, conflict: true }
      }
      return result
    }

    versionRef.current = result.version
    savedSlugRef.current = result.slug
    savedExpirySelection.current = sent.expirySelection
    broadcast({ slug: result.slug, version: result.version })
    setSavedSlug(result.slug)
    setHasPassword(result.hasPassword)
    setSavedExpiresAt(result.expiresAt)
    // The password is stored as a hash, so the edit field goes back to its stored state.
    if (sent.input.password) {
      setPassword((current) => (current === sent.input.password ? "" : current))
      setCommittedPassword((current) => (current === sent.input.password ? "" : current))
    }
    return {
      ok: true,
      saved: {
        ...sent,
        input: {
          ...sent.input,
          slug: result.slug,
          password: storedPasswordField(result.hasPassword),
        },
      },
    }
  }

  const { autosaver, state } = useAutosave({
    value: snapshot,
    initial: { input: initialValue, expirySelection: 0 },
    save: saveEdit,
    validate: (next) => {
      const reason = unsavable(next.input)
      return reason ? t(reason) : null
    },
    manual: !editing,
    // Sign-in leaves the page on purpose once the draft is handed over (handOver below).
    warnOnUnload: () => !handedOver.current,
  })
  autosaverRef.current = autosaver
  const unsaved = state.kind !== "idle" && state.kind !== "saved"

  // A backup of unsaved edits on this device, put back if the tab closed or the network dropped
  // before they reached the server.
  const draftExpiry = editing && expirySelection === savedExpirySelection.current ? "keep" : expiry
  const draftValue = React.useMemo<EditorDraft>(
    () => ({
      ...forDraft(value),
      expiry: draftExpiry,
      automatic: {
        title: automatic.current.title,
        visibility: automatic.current.visibility,
        filenames: files.map((file) => automatic.current.filenames.has(file.id)),
      },
      encrypted,
    }),
    [value, draftExpiry, files, encrypted],
  )
  const [draftReady, setDraftReady] = React.useState(false)
  const [draftNotice, setDraftNotice] = React.useState<
    { kind: "restored" } | { kind: "choose"; savedAt: number } | null
  >(null)
  const {
    draft,
    discard: discardDraft,
    saveNow: saveDraftNow,
  } = useDraftBackup({
    key: draftId,
    value: draftValue,
    baseVersion: editing ? versionRef.current : null,
    dirty: unsaved,
    enabled: draftReady,
  })
  const latestDraftValue = React.useRef(draftValue)
  latestDraftValue.current = draftValue
  const draftChecked = React.useRef(false)

  function applyValue(next: EditorDraft) {
    const nextFiles = next.files.map((file) => newFile(file.name, file.content))
    automatic.current = {
      title: next.automatic?.title ?? false,
      visibility: next.automatic?.visibility ?? false,
      filenames: new Set(
        nextFiles.filter((_, index) => next.automatic?.filenames[index]).map((file) => file.id),
      ),
    }
    setTitle(next.title)
    setDescription(next.description)
    setFiles(nextFiles)
    setActiveId(nextFiles[0]?.id ?? "")
    setVisibility(next.visibility)
    setExpiry(next.expiry)
    setSlug(next.slug)
    setCommittedSlug(next.slug)
    setCollection(next.collection)
    setPasswordOn(next.password !== null)
    setPassword("")
    setCommittedPassword("")
    setBurnAfterRead(next.burnAfterRead)
    setEncrypted(!editing && Boolean(next.encrypted))
  }

  React.useEffect(() => {
    if (draft === undefined || draftChecked.current) return
    draftChecked.current = true
    if (!draft) return setDraftReady(true)

    const started = JSON.stringify(forDraft(initialValue))
    if (JSON.stringify(forDraft(draft.value)) === started) {
      void discardDraft()
      return setDraftReady(true)
    }
    // Typing before the draft arrived, or a draft made against an older version of the paste:
    // let the person pick instead of overwriting either.
    const edited = JSON.stringify(forDraft(latestDraftValue.current)) !== started
    if (edited || (editing && draft.baseVersion !== versionRef.current)) {
      return setDraftNotice({ kind: "choose", savedAt: draft.savedAt })
    }
    applyValue(draft.value)
    setDraftReady(true)
    if (!claim) return setDraftNotice({ kind: "restored" })
    // A draft never keeps the password, so a protected paste waits for it to be typed again.
    if (draft.value.password !== null) {
      setError(t("typeThePasswordAgain"))
      requestAnimationFrame(() => {
        const fields = formRef.current?.querySelectorAll<HTMLInputElement>('input[type="password"]')
        Array.from(fields ?? [])
          .find((field) => field.offsetParent !== null)
          ?.focus()
      })
    } else setAutoSubmit(true)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- guarded by draftChecked so restoration runs once when draft arrives.
  }, [draft])

  // Submits once the restored values have rendered, so the form sends what the guest wrote.
  React.useEffect(() => {
    if (!autoSubmit) return
    setAutoSubmit(false)
    formRef.current?.requestSubmit()
  }, [autoSubmit])

  // Once a restored draft has reached the server there is nothing left to undo.
  React.useEffect(() => {
    if (editing && draftNotice?.kind === "restored" && state.kind === "saved") setDraftNotice(null)
  }, [editing, draftNotice, state])

  // A new custom link moves the page's own address. Do it once everything is saved: the editor
  // starts over at the new address, and anything typed in the meantime comes back from the draft.
  React.useEffect(() => {
    if (!editing || savedSlug === editing || state.kind !== "saved") return
    if (autosaver.hasUnsavedChanges()) return
    React.startTransition(() => {
      router.replace(`/pastes/${savedSlug}/edit`)
      router.refresh()
    })
  }, [editing, savedSlug, state, autosaver, router])

  async function loadLatest() {
    const target = conflictRef.current?.slug ?? savedSlugRef.current
    // Nothing to protect any more, so leaving doesn't ask.
    autosaver.rebase(snapshot)
    await discardDraft()
    window.location.assign(`/pastes/${target}/edit`)
  }

  function keepMine() {
    if (conflictRef.current) versionRef.current = conflictRef.current.version
    setChangedElsewhere(false)
    autosaver.resolveConflict()
  }

  // Discard and Cancel on a new paste throw the work away, so the draft on this device goes too.
  // Otherwise a pasted secret would come back the next time the editor opens. The draft only
  // returns after the page was left some other way, such as a closed tab or a crash. Navigation
  // waits for the delete, so the editor never unmounts with the draft still stored.
  function discardAndLeave(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    setDraftNotice(null)
    void discardDraft()
      .catch(() => {})
      .then(() => router.push(cancelHref))
  }

  // Editing has no save button: this leaves once the last edit is on the server.
  async function finish() {
    const saved = await autosaver.flush()
    if (!saved && !window.confirm(t("someChangesHavenTBeenSaved"))) {
      return
    }
    // Best effort: failing to close the revision only means the next edit may share it.
    if (saved) await finishEditing(savedSlugRef.current).catch(() => {})
    router.push(`/pastes/${savedSlugRef.current}`)
  }

  function updateActive(patch: Partial<EditorFile>) {
    if (!active) return
    if (patch.name !== undefined) automatic.current.filenames.delete(active.id)
    updateFiles(
      files.map((file) => {
        if (file.id !== active.id) return file
        const next = { ...file, ...patch }
        return automatic.current.filenames.has(file.id)
          ? { ...next, name: suggestedFilename(next) }
          : next
      }),
    )
  }

  function updateFiles(next: EditorFile[]) {
    setFiles(next)
    // The title stays readable to the server, so an encrypted paste never takes one from its
    // files, and it is never suggested as public.
    if (encryptedRef.current) return
    if (automatic.current.title) setTitle(suggestedTitle(next))
    if (automatic.current.visibility) {
      setVisibility((current) => suggestedVisibility(next, current))
    }
  }

  function changeEncrypted(on: boolean) {
    setEncrypted(on)
    if (automatic.current.title) setTitle(on ? t("encryptedPaste") : suggestedTitle(files))
    if (on && visibility === "public") {
      automatic.current.visibility = false
      setVisibility("unlisted")
    }
  }

  function addFile() {
    const file = newFile(`untitled-${files.length + 1}.txt`)
    if (!editing) automatic.current.filenames.add(file.id)
    setFiles((current) => [...current, file])
    setActiveId(file.id)
    setPreview(false)
    return file.id
  }

  function removeFile(id: string) {
    if (files.length === 1) return
    const index = files.findIndex((file) => file.id === id)
    const removed = files[index]
    const next = files.filter((file) => file.id !== id)
    updateFiles(next)
    if (id === activeId) setActiveId(next[Math.max(0, index - 1)]?.id ?? "")
    if (!removed) return

    // Undo puts the file back where it was, with its content and its undo history.
    const toastId = showUndo({
      labels: { undo: feedbackT("undo"), error: feedbackT("undoError") },
      message: t("removedFile", { name: removed.name }),
      undo: async () => {
        const current = latestFiles.current
        if (current.some((file) => file.id === removed.id)) return
        updateFiles([...current.slice(0, index), removed, ...current.slice(index)])
        setActiveId(removed.id)
        setPreview(false)
      },
    })
    removalToasts.current.add(toastId)
  }

  // The toasts above only make sense while the editor is open.
  React.useEffect(() => {
    const toasts = removalToasts.current
    return () => {
      for (const id of toasts) toast.dismiss(id)
    }
  }, [])

  function trackCursor(textarea: HTMLTextAreaElement) {
    const position = textarea.selectionStart
    let line = 1
    let start = 0
    for (let index = 0; index < position; index++) {
      if (textarea.value.charCodeAt(index) === 10) {
        line++
        start = index + 1
      }
    }
    const column = position - start + 1
    setCursor((current) =>
      current.line === line && current.column === column ? current : { line, column },
    )
  }

  // Undo and Redo walk this file's own history (see useEditorHistory), not the browser's, so they
  // keep working after Tab, after switching files and across saves.
  function step(direction: "undo" | "redo") {
    if (!active) return
    const result = history.step(active.id, active.content, direction)
    if (!result) return
    pendingSelection.current = result
    updateActive({ content: result.value })
  }

  // Latest `step` for the native listener below, which is attached once.
  const stepRef = React.useRef(step)
  React.useEffect(() => {
    stepRef.current = step
  })

  // The Edit menu and a phone's shake-to-undo bypass the keyboard: catch them as well.
  const bindTextarea = React.useCallback((textarea: HTMLTextAreaElement | null) => {
    textareaRef.current = textarea
    if (!textarea) return
    function onBeforeInput(event: InputEvent) {
      if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return
      event.preventDefault()
      stepRef.current(event.inputType === "historyRedo" ? "redo" : "undo")
    }
    textarea.addEventListener("beforeinput", onBeforeInput)
    return () => {
      textarea.removeEventListener("beforeinput", onBeforeInput)
      textareaRef.current = null
    }
  }, [])

  React.useLayoutEffect(() => {
    const selection = pendingSelection.current
    const textarea = textareaRef.current
    if (!selection || !textarea) return
    pendingSelection.current = null
    textarea.setSelectionRange(
      selection.selectionStart,
      selection.selectionEnd,
      selection.selectionDirection,
    )
    trackCursor(textarea)
  })

  function onEditorKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return
    if (
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      event.key === "Escape"
    ) {
      exitOnTab.current = true
      event.stopPropagation()
      return
    }
    if (
      event.key === "Tab" &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      exitOnTab.current
    ) {
      exitOnTab.current = false
      return
    }
    if (!["Shift", "Control", "Alt", "Meta"].includes(event.key)) exitOnTab.current = false

    // ⌘Z / ⌘⇧Z (and Ctrl+Y off the Mac) go through our own history.
    const undo = matchesCombo(event, shortcut("undo").keys)
    const redo =
      matchesCombo(event, shortcut("redo").keys) ||
      (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "y")
    if (undo || redo) {
      event.preventDefault()
      step(undo ? "undo" : "redo")
      return
    }

    // Option and AltGr produce braces on many keyboard layouts; keep their text keys working.
    const textKey =
      event.key.length === 1 &&
      !event.metaKey &&
      (!event.ctrlKey || event.getModifierState("AltGraph"))
    if (!active || (!textKey && (event.altKey || event.ctrlKey || event.metaKey))) return
    const textarea = event.currentTarget
    const before = snapshotOf(textarea)
    const next = editorEdit(before, event.key, indentUnit(indentation), event.shiftKey)
    if (!next) return
    event.preventDefault()
    history.moveCaret(active.id, before)
    if (next.value === before.value) {
      textarea.setSelectionRange(next.selectionStart, next.selectionEnd, next.selectionDirection)
      history.moveCaret(active.id, next)
      trackCursor(textarea)
      return
    }
    history.edit(active.id, before.value, next, "other")
    pendingSelection.current = next
    updateActive({ content: next.value })
  }

  function submit() {
    if (editing) {
      void finish()
      return
    }
    // A second ⌘S or ⌘↵ while the first is still saving must not create the paste twice.
    if (pending) return
    setError(null)
    if (guest) {
      void handOver()
      return
    }
    if (slugStatus === "taken") {
      setError(t("linkTaken", { link: `${host}/${slug}` }))
      return
    }

    startTransition(async () => {
      // Encrypted: the server gets one ciphertext file and the key's public id. The description
      // and the files' names and contents exist in the clear only in this browser.
      const key = encrypted ? generateKey() : null
      const sent: SavePasteInput = key
        ? {
            ...value,
            description: "",
            files: [
              {
                name: ENCRYPTED_FILE_NAME,
                content: await encryptPayload(
                  { description, files: files.map(({ name, content }) => ({ name, content })) },
                  key,
                ),
              },
            ],
            encryption: { keyId: await keyIdOf(key) },
          }
        : value
      const result = await savePaste(sent).catch(() => null)

      if (!result) {
        setError(t("couldnTSaveThePasteCheck"))
        return
      }
      if (!result.ok) {
        setError(result.error)
        return
      }
      track("paste_created", {
        files: files.length,
        visibility,
        expiry,
        burn_after_read: burnAfterRead,
        password: passwordOn,
        custom_link: Boolean(slugForSave),
        invites: 0,
        encrypted,
      })
      toast.success(t("pasteCreated"))
      autosaver.rebase(snapshot)
      await discardDraft()
      // The draft the guest was writing before they signed in is done too.
      const guestDraft = draft?.value.guestDraft
      if (claim && guestDraft) await indexedDbDrafts.delete(guestDraft).catch(() => {})
      // The paste's page finds the key in this browser's key ring. Where storage is blocked the
      // key rides in the fragment instead, which is never sent to the server.
      const remembered = key ? await rememberKey(key) : true
      const path = `/pastes/${result.slug}`
      router.push(key && !remembered ? withKeyFragment(path, key) : path)
    })
  }

  // A guest's paste goes through sign-in, which may leave this page for GitHub, Google or an email
  // link. The paste goes into a draft that /new?claim=1 picks up and creates once they are back.
  async function handOver() {
    const reason = unsavable(value)
    if (reason) {
      setError(t(reason))
      return
    }
    const handed: EditorDraft = { ...latestDraftValue.current, guestDraft: draftId }
    const result = await indexedDbDrafts
      .put(draftKey(GUEST_CLAIM_SCOPE, undefined), {
        baseVersion: null,
        savedAt: Date.now(),
        value: handed,
      })
      .catch(() => ({ kind: "unavailable" as const }))
    if (result.kind === "unavailable") {
      setError(t("draftSaveUnavailable"))
      return
    }
    handedOver.current = true
    setSignInOpen(true)
  }

  // Latest handlers for the window listener below, which is attached once.
  const saveRef = React.useRef<() => void>(() => {})
  React.useEffect(() => {
    saveRef.current = async () => {
      // An open paste saves as you go, so ⌘S just pushes the pending edit out. A new paste has
      // nowhere to be saved yet, so ⌘S keeps what's typed as a draft on this device.
      if (editing) void autosaver.flush()
      else {
        const result = await saveDraftNow()
        switch (result.kind) {
          case "saved":
            toast.success(t("draftSavedOnThisDevice"))
            break
          case "unavailable":
            toast.error(t("draftSaveUnavailable"))
            break
          case "skipped":
            break
          default: {
            const exhaustive: never = result
            return exhaustive
          }
        }
      }
    }
  })

  React.useEffect(() => {
    // ⌘↵ creates the paste (or finishes editing it); ⌘S saves without leaving. ⌘S is claimed even
    // while something else has focus, since the browser would otherwise offer to save the page.
    function onKeyDown(event: KeyboardEvent) {
      const submits = matchesCombo(event, shortcut("submit").keys)
      const saves = matchesCombo(event, shortcut("save").keys)
      if ((!submits && !saves) || event.defaultPrevented) return
      event.preventDefault()
      // A dialog or menu in front owns the keyboard.
      if (event.repeat || isOverlayOpen()) return
      if (saves) saveRef.current()
      else formRef.current?.requestSubmit()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const cancelHref = editing ? `/pastes/${savedSlug}` : guest ? "/" : "/pastes"

  // The options, laid out for the desktop side panel or (large) for the mobile settings sheet, in
  // the same order.
  function optionSections(large: boolean): PanelSection[] {
    const passwordField = passwordOn ? (
      <>
        <PasswordInput
          value={password}
          onChange={setPassword}
          onCommit={editing ? () => setCommittedPassword(password) : undefined}
          placeholder={hasPassword ? t("leaveEmptyToKeepTheCurrent") : t("password")}
          large={large}
        />
        {editing && !hasPassword && !committedPassword ? (
          <p className="text-xs text-muted-foreground">{t("anyoneWithTheLinkCanOpenMessage")}</p>
        ) : null}
      </>
    ) : null

    const sections: PanelSection[] = [
      {
        id: "access",
        label: t("visibilityExpiry"),
        icon: EyeIcon,
        content: (
          <>
            <SegmentedControl
              aria-label={t("visibility")}
              value={visibility}
              onValueChange={(next) => {
                automatic.current.visibility = false
                setVisibility(next)
              }}
              options={visibilityOptions
                // A public listing would show an encrypted paste without its key.
                .filter((option) => !(encrypted && option.value === "public"))
                .map((option) => ({
                  ...option,
                  label: t("visibilityValue", { value: option.value }),
                }))}
              itemClassName={large ? "py-2 text-sm" : undefined}
            />
            <p className="text-xs text-muted-foreground">
              {t("visibilityHelp", { value: visibility })}
            </p>
            <div className="mt-1 flex flex-col gap-2">
              <span className="text-muted-foreground">{t("expiresAfter")}</span>
              <ExpiryChips
                value={expiry}
                onChange={setExpiry}
                options={expiryOptions.map((option) => ({
                  ...option,
                  label: t("expiryValue", { value: option.value }),
                  valueLabel: t("expiryLong", { value: option.value }),
                }))}
                currentExpiry={expiryLabel}
              />
            </div>
          </>
        ),
      },
      {
        id: "slug",
        label: t("customLink"),
        icon: LinkIcon,
        content: (
          <SlugInput
            value={slug}
            handle={handle}
            onChange={setSlug}
            onCommit={editing ? () => setCommittedSlug(slug) : undefined}
            status={slugStatus}
            large={large}
          />
        ),
      },
      {
        id: "collection",
        label: t("collection"),
        icon: FolderIcon,
        marked: collection !== null,
        content: (
          <CollectionSelect
            value={collection}
            onChange={setCollection}
            collections={collections}
            large={large}
          />
        ),
      },
      {
        id: "protection",
        label: t("protection"),
        icon: LockIcon,
        marked: passwordOn || burnAfterRead || encrypted,
        content: (
          <>
            {editing ? null : (
              <ToggleRow
                label={t("endToEndEncryption")}
                description={t("encryptedInThisBrowser")}
                help={t("encryptionHelp")}
                checked={encrypted}
                onCheckedChange={changeEncrypted}
                large={large}
              />
            )}
            <ToggleRow
              label={t("password")}
              description={t("visitorsMustEnterItToView")}
              checked={passwordOn}
              onCheckedChange={setPasswordOn}
              large={large}
            />
            {passwordField}
            <ToggleRow
              label={t("burnAfterReading")}
              description={t("deletedAfterTheFirstView")}
              checked={burnAfterRead}
              onCheckedChange={setBurnAfterRead}
              large={large}
            />
          </>
        ),
      },
    ]
    // A custom link and a collection need an account, so a guest sees them without their controls.
    if (!guest) return sections
    const needsAccount: Record<string, string> = {
      slug: t("signInForCustomLink"),
      collection: t("signInForCollection"),
    }
    return sections.map((section) =>
      needsAccount[section.id]
        ? { ...section, content: null, disabled: needsAccount[section.id] }
        : section,
    )
  }

  const panelSections = optionSections(false)
  const heading = editing ? t("editPaste") : t("newPaste")

  return (
    <>
      <PageTopBar
        parent={
          editing
            ? { href: `/pastes/${editing}`, label: initial.title || t("editPaste") }
            : undefined
        }
        title={
          <>
            {heading}
            {editing ? <AutosaveStatus state={state} className="hidden lg:inline" /> : null}
          </>
        }
        actions={
          <>
            {editing || guest ? null : (
              <Button
                variant="destructive"
                size="lg"
                render={<Link href={cancelHref} onClick={discardAndLeave} />}
                nativeButton={false}
              >
                {t("discard")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="lg"
              aria-pressed={preview}
              onClick={() => setPreview((value) => !value)}
            >
              <EyeIcon />
              {preview ? t("edit") : t("preview")}
            </Button>
            <Button type="submit" form={formId} size="lg" loading={pending} className="gap-2">
              {editing
                ? t("done")
                : guest
                  ? t("signInToShare")
                  : pending
                    ? t("saving")
                    : t("createPaste")}
              <ShortcutKeys
                id="submit"
                className="bg-primary-foreground/20 text-primary-foreground"
              />
            </Button>
          </>
        }
      />
      <form
        ref={formRef}
        id={formId}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        className={cn(
          "@container/editor flex min-h-svh flex-col lg:min-h-0 lg:gap-5 lg:p-7",
          guest && "mx-auto w-full max-w-[1440px]",
        )}
      >
        {/* Mobile header from the Paper "New paste" artboard */}
        <GroupedCanvas />
        <div className="sticky top-0 z-20 box-content flex min-h-[52px] flex-wrap items-center gap-1 bar-translucent pt-[env(safe-area-inset-top)] pr-[max(0.5rem,env(safe-area-inset-right))] pl-[max(0.5rem,env(safe-area-inset-left))] max-lg:order-first lg:hidden">
          {editing ? (
            <Button
              type="button"
              variant="ghost"
              size="xl"
              aria-label={t("backToPaste")}
              onClick={() => void finish()}
              className="w-10 px-0"
            >
              <ChevronLeftIcon className="size-5" />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="xl"
              render={<Link href={cancelHref} onClick={guest ? undefined : discardAndLeave} />}
              nativeButton={false}
              className="px-2 text-[17px] font-normal text-link"
            >
              {t("cancel")}
            </Button>
          )}
          <h1 className="order-first min-w-0 flex-1 basis-full truncate text-center text-[17px] leading-[22px] font-semibold @min-[20rem]/editor:order-none @min-[20rem]/editor:basis-0">
            {heading}
          </h1>
          <Button
            type="button"
            variant="ghost"
            size="xl"
            onClick={() => setPreview((value) => !value)}
            aria-pressed={preview}
            className={cn("px-2 text-[17px] font-normal text-link", preview && "font-semibold")}
          >
            {preview ? t("edit") : t("preview")}
          </Button>
        </div>
        <h1 className="sr-only max-lg:hidden">{heading}</h1>

        {/* On phones the title and description open the code card, like the first rows of a panel. */}
        <div className="mx-4 mt-2 flex min-w-0 flex-col gap-0.5 rounded-t-lg border-b border-border bg-card px-4 py-3 lg:m-0 lg:gap-1.5 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0">
          <textarea
            ref={titleRef}
            aria-label={t("title")}
            rows={1}
            value={title}
            // A title is one line: Enter moves on to the description and pasted breaks become spaces.
            onChange={(event) => {
              automatic.current.title = false
              setTitle(event.target.value.replace(/\r?\n/g, " "))
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.currentTarget.form
                ?.querySelector<HTMLInputElement>("[data-description]")
                ?.focus()
            }}
            placeholder={t("untitledPaste")}
            maxLength={120}
            required
            className="block w-full resize-none overflow-hidden bg-transparent text-[17px] leading-[22px] caret-highlight outline-none placeholder:text-muted-foreground lg:font-heading lg:text-[32px] lg:leading-[38px] lg:font-bold lg:tracking-[-0.02em] lg:placeholder:text-muted-foreground/50"
          />
          <input
            data-description=""
            aria-label={t("description")}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("addADescriptionOptional")}
            maxLength={280}
            className="w-full bg-transparent text-[15px] leading-5 text-muted-foreground outline-none placeholder:text-muted-foreground/70 focus:text-foreground lg:text-sm lg:leading-5 lg:text-foreground lg:placeholder:text-muted-foreground"
          />
        </div>

        {/* Status and notices sit above the phone's title card, so they never split it from the code. */}
        <div className="flex flex-col gap-3 empty:hidden max-lg:order-first max-lg:pb-2 lg:contents">
          {editing ? <AutosaveStatus state={state} className="px-4 lg:hidden" /> : null}

          {state.kind === "conflict" ? (
            <ConflictBanner onLoadLatest={() => void loadLatest()} onKeepMine={keepMine} />
          ) : changedElsewhere ? (
            <DraftNotice
              message={t("thisPasteWasJustSavedIn")}
              actions={[
                { label: t("loadLatest"), onClick: () => void loadLatest(), primary: true },
              ]}
            />
          ) : null}

          {draftNotice?.kind === "restored" ? (
            <DraftNotice
              message={t("restoredTheChangesYouHadnT")}
              actions={[
                {
                  label: t("undo"),
                  onClick: () => {
                    applyValue({ ...initialValue, automatic: initialAutomatic })
                    setDraftNotice(null)
                  },
                },
                { label: t("dismiss"), onClick: () => setDraftNotice(null), primary: true },
              ]}
            />
          ) : null}

          {draftNotice?.kind === "choose" && draft ? (
            <DraftNotice
              message={t("draftKept", { savedAt: formatDateTime(draftNotice.savedAt, locale) })}
              actions={[
                {
                  label: t("discardDraft"),
                  onClick: () => {
                    void discardDraft()
                    setDraftNotice(null)
                    setDraftReady(true)
                  },
                },
                {
                  label: t("restoreDraft"),
                  primary: true,
                  onClick: () => {
                    applyValue(draft.value)
                    setDraftNotice({ kind: "restored" })
                    setDraftReady(true)
                  },
                },
              ]}
            />
          ) : null}

          <FormError message={error} className="mx-4 lg:mx-0" />
        </div>

        <SidePanelProvider>
          <div className="flex flex-1 flex-col gap-5 lg:flex-row lg:items-start">
            <div className="overflow-hidden mx-4 flex min-h-[260px] min-w-0 flex-1 flex-col rounded-b-lg bg-card lg:mx-0 lg:min-h-[548px] lg:rounded-lg lg:border lg:border-border lg:bg-transparent">
              <FileTabs
                files={files}
                panelId={filePanelId}
                activeId={active?.id}
                onSelect={setActiveId}
                onRename={(id, name) => {
                  if (files.find((file) => file.id === id)?.name === name) return
                  automatic.current.filenames.delete(id)
                  updateFiles(files.map((file) => (file.id === id ? { ...file, name } : file)))
                }}
                onRemove={removeFile}
                onAdd={addFile}
                onChangeLanguage={() => setLanguageOpen(true)}
                trailing={sharedEdit ? undefined : <SidePanelToggle />}
              />

              <div
                id={filePanelId}
                role="tabpanel"
                aria-labelledby={`${filePanelId}-tab-${files.findIndex((file) => file.id === active?.id)}`}
                className="flex flex-1 flex-col"
              >
                {preview ? (
                  isMarkdownLanguage(language.id) ? (
                    <MarkdownBlock
                      content={active?.content ?? ""}
                      className="flex-1 bg-card lg:bg-background"
                    />
                  ) : (
                    <CodeBlock
                      content={active?.content || " "}
                      highlighted={previewLines}
                      lineNumbers={lineNumbers}
                      className="flex-1 bg-card lg:bg-muted lg:dark:bg-sidebar"
                    />
                  )
                ) : (
                  <div className="group/code flex flex-1 gap-[18px] overflow-auto bg-card p-4 font-mono text-[13px] leading-[22px] lg:bg-muted lg:dark:bg-sidebar">
                    {lineNumbers && !plainEditor ? (
                      <div
                        aria-hidden="true"
                        style={{ minWidth: `${String(lineCount).length}ch` }}
                        className="shrink-0 text-right text-muted-foreground tabular-nums select-none"
                      >
                        {Array.from({ length: lineCount }, (_, index) => (
                          <div
                            key={index}
                            className={cn(
                              index + 1 === cursor.line &&
                                "group-focus-within/code:text-foreground",
                            )}
                          >
                            {index + 1}
                          </div>
                        ))}
                      </div>
                    ) : null}
                    <HighlightedTextarea
                      aria-label={t("contentsOf", { name: active?.name ?? t("file") })}
                      onBlur={() => {
                        exitOnTab.current = false
                      }}
                      lines={lines}
                      plain={plainEditor}
                      activeLine={cursor.line}
                      value={active?.content ?? ""}
                      ref={bindTextarea}
                      onChange={(event) => {
                        const textarea = event.target
                        if (active) {
                          history.edit(
                            active.id,
                            active.content,
                            snapshotOf(textarea),
                            editKind((event.nativeEvent as InputEvent).inputType),
                          )
                        }
                        updateActive({ content: textarea.value })
                        trackCursor(textarea)
                      }}
                      onSelect={(event) => {
                        if (active) history.moveCaret(active.id, snapshotOf(event.currentTarget))
                        trackCursor(event.currentTarget)
                      }}
                      onKeyDown={onEditorKeyDown}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      placeholder={t("pasteOrTypeCode")}
                      rows={plainEditor ? 12 : Math.max(lineCount, 12)}
                      wrap="off"
                      metricsClassName="text-base leading-[22px] lg:text-[13px] lg:leading-[22px]"
                    />
                  </div>
                )}
              </div>

              {secret ? (
                <p
                  role="status"
                  className="border-t border-primary bg-primary/5 px-4 py-2 text-xs text-link"
                >
                  {visibility === "private"
                    ? t.rich("secretWarningPrivate", {
                        line: secret.line,
                        file: secret.file,
                        name: secret.name,
                        link: (chunks) => (
                          <a
                            href="/secrets"
                            target="_blank"
                            rel="noopener"
                            className="font-medium underline underline-offset-2"
                          >
                            {chunks}
                          </a>
                        ),
                      })
                    : t(visibility === "public" ? "secretWarningPublic" : "secretWarningUnlisted", {
                        line: secret.line,
                        file: secret.file,
                        name: secret.name,
                      })}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                <LanguagePicker
                  value={language.id}
                  onValueChange={(id) => {
                    if (active)
                      updateActive({ name: renameForLanguage(active.name, getLanguage(id)) })
                  }}
                  side="top"
                  open={languageOpen}
                  onOpenChange={setLanguageOpen}
                  aria-label={t("languageName", { name: language.name })}
                  className="rounded-md -my-1.5 -ml-1.5 flex h-10 items-center gap-2 px-1.5 outline-none lg:my-0 lg:h-auto lg:py-0.5 hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 data-popup-open:bg-muted"
                >
                  <LanguageIcon language={language.id} />
                  <span className="font-medium text-foreground">{language.name}</span>
                  <ChevronDownIcon className="size-3" />
                </LanguagePicker>
                <span className="tabular-nums">
                  {t("cursorPosition", { line: cursor.line, column: cursor.column })} ·{" "}
                  {t("fileCount", { count: files.length })} · {formatBytes(totalBytes, locale)}
                </span>
              </div>
            </div>

            {sharedEdit ? null : (
              <SidePanel
                label={t("options")}
                sections={panelSections}
                // A claimed draft with a password opens Protection, where it is typed again.
                defaultOpen={claim ? ["access", "protection"] : ["access"]}
              />
            )}
          </div>
        </SidePanelProvider>

        {/* The phone's settings: the common ones as rows, the rest behind More options. */}
        {sharedEdit ? null : (
          <div className="mx-4 mt-7 flex flex-col gap-7 lg:hidden">
            <div className={cn(groupedPanelClass, "pl-4")}>
              <div className={groupedSettingRowClass}>
                <span className="flex-1">{t("visibility")}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={t("visibility")} className={phoneValueClass}>
                    <span className="truncate">{t("visibilityValue", { value: visibility })}</span>
                    <GroupedChevron />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {visibilityOptions
                      // A public listing would show an encrypted paste without its key.
                      .filter((option) => !(encrypted && option.value === "public"))
                      .map((option) => (
                        <DropdownMenuItem
                          key={option.value}
                          className="h-10"
                          onClick={() => {
                            automatic.current.visibility = false
                            setVisibility(option.value)
                          }}
                        >
                          {t("visibilityValue", { value: option.value })}
                          {option.value === visibility ? (
                            <CheckIcon className="ml-auto text-foreground!" />
                          ) : null}
                        </DropdownMenuItem>
                      ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              <div className={groupedSettingRowClass}>
                <span className="flex-1">{t("expires")}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger aria-label={t("expires")} className={phoneValueClass}>
                    <span className="truncate">
                      {draftExpiry === "keep"
                        ? (expiryLabel ?? t("keep"))
                        : t("expiryLong", { value: expiry })}
                    </span>
                    <GroupedChevron />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {[
                      ...(expiryLabel ? (["keep"] as const) : []),
                      ...expiryOptions.map((o) => o.value),
                    ].map((value) => (
                      <DropdownMenuItem
                        key={value}
                        className="h-10"
                        onClick={() => setExpiry(value)}
                      >
                        {value === "keep" ? t("keep") : t("expiryLong", { value })}
                        {value === expiry ? (
                          <CheckIcon className="ml-auto text-foreground!" />
                        ) : null}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
              {collections.length > 0 ? (
                <div className={groupedSettingRowClass}>
                  <span className="flex-1">{t("collection")}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label={t("collection")} className={phoneValueClass}>
                      <span className="truncate">
                        {collections.find((item) => item.slug === collection)?.name ??
                          t("noCollection")}
                      </span>
                      <GroupedChevron />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {[null, ...collections.map((item) => item.slug)].map((value) => (
                        <DropdownMenuItem
                          key={value ?? "none"}
                          className="h-10"
                          onClick={() => setCollection(value)}
                        >
                          {value === null
                            ? t("noCollection")
                            : collections.find((item) => item.slug === value)?.name}
                          {value === collection ? (
                            <CheckIcon className="ml-auto text-foreground!" />
                          ) : null}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ) : guest ? (
                <div aria-disabled className={groupedSettingRowClass}>
                  <span className="flex-1 text-muted-foreground">{t("collection")}</span>
                  <span className="text-muted-foreground">{t("signInToUse")}</span>
                </div>
              ) : null}
              <div className={groupedSettingRowClass}>
                <span className="flex-1">{t("password")}</span>
                <Switch
                  aria-label={t("password")}
                  checked={passwordOn}
                  onCheckedChange={setPasswordOn}
                />
              </div>
              {passwordOn ? (
                <div className="flex flex-col gap-2 border-b border-border py-3 pr-4 last:border-b-0">
                  <PasswordInput
                    value={password}
                    onChange={setPassword}
                    onCommit={editing ? () => setCommittedPassword(password) : undefined}
                    placeholder={hasPassword ? t("leaveEmptyToKeepTheCurrent") : t("password")}
                    large
                  />
                </div>
              ) : null}
            </div>
            <div className={cn(groupedPanelClass, "pl-4")}>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setSettingsOpen(true)}
                className={cn(groupedSettingRowClass, "w-full text-left active:opacity-60")}
              >
                <span className="flex-1">{t("moreOptions")}</span>
                {burnAfterRead || encrypted ? (
                  <LockIcon aria-hidden className="size-4 text-muted-foreground" />
                ) : null}
                <GroupedChevron />
              </button>
            </div>
          </div>
        )}

        {/* Mobile bottom bar with the one primary action. It steps aside while the on-screen keyboard
          is up, so the code being typed stays in view. */}
        <div
          hidden={keyboardUp}
          className="sticky bottom-0 z-20 mt-7 box-content flex min-h-16 flex-wrap items-center gap-2 border-t border-border bg-background pr-[max(1rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(1rem,env(safe-area-inset-left))] lg:hidden"
        >
          <Button
            type="submit"
            size="xl"
            loading={pending}
            className="h-auto min-h-[38px] max-w-full flex-1 px-4 py-2 whitespace-normal"
          >
            {editing
              ? t("done")
              : guest
                ? t("signInToShare")
                : pending
                  ? t("saving")
                  : t("createPaste")}
          </Button>
        </div>

        {sharedEdit ? null : (
          <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
            <SheetContent side="bottom" className="lg:hidden">
              <SheetHeader title={t("pasteSettings")} closeLabel={t("close")} />
              <SheetBody className="flex flex-col divide-y divide-border pb-0 text-sm">
                {optionSections(true).map((section) => (
                  <section key={section.id} className="flex flex-col gap-3 py-4 first:pt-2">
                    <h2
                      className={cn(
                        "flex items-center gap-2 font-medium",
                        section.disabled && "text-muted-foreground",
                      )}
                    >
                      <section.icon className="size-4 text-muted-foreground" />
                      {section.label}
                    </h2>
                    {section.disabled ? (
                      <p className="text-muted-foreground">{section.disabled}</p>
                    ) : (
                      section.content
                    )}
                  </section>
                ))}
              </SheetBody>
              <div className="shrink-0 border-t border-border px-4 py-3">
                <SheetClose render={<Button variant="inverted" size="xl" className="w-full" />}>
                  {t("done")}
                </SheetClose>
              </div>
            </SheetContent>
          </Sheet>
        )}
        {guest && signInOpen ? (
          <GuestSignInDialog
            open={signInOpen}
            onOpenChange={(open) => {
              handedOver.current = open
              setSignInOpen(open)
            }}
            socialProviders={guest.socialProviders}
            signUpClosed={guest.signUpClosed}
            summary={{
              title,
              language: language.id,
              detail: `${t("visibilityValue", { value: visibility })} · ${t("expiryLong", { value: expiry })}`,
            }}
          />
        ) : null}
      </form>
    </>
  )
}

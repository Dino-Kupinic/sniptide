// A small client for the parts of the Resend API that product update emails use: contacts in one
// segment and their topics, broadcasts to that segment, and single test emails. The app uses the contact calls to
// keep subscribers in step, and the admin app uses the broadcast calls to send. Plain fetch keeps
// the SDK out of self-hosted builds, which never call it.

const API = "https://api.resend.com"

export class ResendError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = "ResendError"
  }
}

// A contact as Resend reports it. Addresses compare in lowercase, as Resend stores them.
export interface ResendContact {
  email: string
  unsubscribed: boolean
}

export interface ResendClient {
  // Subscribes an address to broadcasts and puts it in the segment, creating the contact when
  // Resend doesn't know it yet.
  subscribe(email: string): Promise<void>
  // Marks the contact unsubscribed from every broadcast. Unknown addresses are left alone.
  unsubscribe(email: string): Promise<void>
  // Deletes the contact, for a deleted account or an address that is no longer the account's.
  remove(email: string): Promise<void>
  // Opts the contact in to or out of each topic, which decides the kinds of email it gets.
  setTopics(email: string, topics: { id: string; subscribed: boolean }[]): Promise<void>
  // The contact for an address, or null when Resend doesn't know it.
  getContact(email: string): Promise<ResendContact | null>
  // Creates a subscribed contact in the segment with its topics in one request.
  createContact(email: string, topics?: { id: string; subscribed: boolean }[]): Promise<void>
  // Adds a known contact to the segment.
  addToSegment(email: string): Promise<void>
  // Whether a known contact is in the segment.
  inSegment(email: string): Promise<boolean>
  // Whether the segment holds at least one contact. A broadcast to an empty segment fails.
  segmentHasContacts(): Promise<boolean>
  createBroadcast(input: {
    name: string
    from: string
    subject: string
    html: string
    text: string
    // Sends only to contacts in the segment that opted in to this topic.
    topicId?: string
  }): Promise<string>
  sendBroadcast(id: string, scheduledAt?: string): Promise<void>
  sendEmail(input: {
    from: string
    to: string
    subject: string
    html: string
    text: string
    // Resend sends one email per key within 24 hours, so a retried send doesn't repeat it.
    idempotencyKey?: string
  }): Promise<void>
}

export function createResendClient(
  { apiKey, segmentId }: { apiKey: string; segmentId: string },
  fetcher: typeof fetch = fetch,
): ResendClient {
  async function call(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ) {
    const response = await fetcher(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => "")
      throw new ResendError(
        response.status,
        `Resend ${method} ${path.split("/")[1]} failed with ${response.status}: ${detail.slice(0, 200)}`,
      )
    }
    return (await response.json().catch(() => ({}))) as Record<string, unknown>
  }
  const topicBody = (topics: { id: string; subscribed: boolean }[]) =>
    topics.map((topic) => ({
      id: topic.id,
      subscription: topic.subscribed ? "opt_in" : "opt_out",
    }))
  const contact = (email: string) => `/contacts/${encodeURIComponent(email)}`
  const ignoreMissing = (error: unknown) => {
    if (!(error instanceof ResendError && error.status === 404)) throw error
  }

  return {
    async subscribe(email) {
      try {
        await call("PATCH", contact(email), { unsubscribed: false })
      } catch (error) {
        ignoreMissing(error)
        await call("POST", "/contacts", {
          email,
          unsubscribed: false,
          segments: [{ id: segmentId }],
        })
        return
      }
      await call("POST", `${contact(email)}/segments/${encodeURIComponent(segmentId)}`)
    },
    async unsubscribe(email) {
      await call("PATCH", contact(email), { unsubscribed: true }).catch(ignoreMissing)
    },
    async remove(email) {
      await call("DELETE", contact(email)).catch(ignoreMissing)
    },
    async setTopics(email, topics) {
      await call("PATCH", `${contact(email)}/topics`, topicBody(topics))
    },
    async getContact(email) {
      try {
        const found = await call("GET", contact(email))
        return {
          email: String(found.email ?? email).toLowerCase(),
          unsubscribed: found.unsubscribed === true,
        }
      } catch (error) {
        ignoreMissing(error)
        return null
      }
    },
    async createContact(email, topics = []) {
      await call("POST", "/contacts", {
        email,
        unsubscribed: false,
        segments: [{ id: segmentId }],
        ...(topics.length ? { topics: topicBody(topics) } : {}),
      })
    },
    async addToSegment(email) {
      await call("POST", `${contact(email)}/segments/${encodeURIComponent(segmentId)}`)
    },
    async inSegment(email) {
      const page = await call("GET", `${contact(email)}/segments?limit=100`)
      const data = Array.isArray(page.data) ? (page.data as Record<string, unknown>[]) : []
      return data.some((segment) => segment.id === segmentId)
    },
    async segmentHasContacts() {
      const page = await call(
        "GET",
        `/contacts?${new URLSearchParams({ segment_id: segmentId, limit: "1" })}`,
      )
      return Array.isArray(page.data) && page.data.length > 0
    },
    async createBroadcast({ topicId, ...input }) {
      const created = await call("POST", "/broadcasts", {
        ...input,
        segment_id: segmentId,
        ...(topicId ? { topic_id: topicId } : {}),
      })
      if (typeof created.id !== "string") throw new Error("Resend returned no broadcast id")
      return created.id
    },
    async sendBroadcast(id, scheduledAt) {
      await call(
        "POST",
        `/broadcasts/${encodeURIComponent(id)}/send`,
        scheduledAt ? { scheduled_at: scheduledAt } : undefined,
      )
    },
    async sendEmail({ idempotencyKey, ...input }) {
      await call(
        "POST",
        "/emails",
        input,
        idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
      )
    },
  }
}

export type ContactSync = "created" | "added" | "present" | "unsubscribed"

// Puts a subscribed account's address in the segment without undoing a choice the person made at
// Resend. A new contact is created in the segment with the account's topics. A known contact joins
// the segment and keeps the topics it has, because Resend's preference page may have changed them.
// A contact that unsubscribed through Resend's unsubscribe link stays unsubscribed. Running it
// twice changes nothing the second time. A dry run only reads, and reports what it would do.
export async function syncContact(
  resend: ResendClient,
  email: string,
  topics: { id: string; subscribed: boolean }[],
  { dryRun = false }: { dryRun?: boolean } = {},
): Promise<ContactSync> {
  const known = await resend.getContact(email)
  if (!known) {
    if (!dryRun) await resend.createContact(email, topics)
    return "created"
  }
  if (known.unsubscribed) return "unsubscribed"
  if (await resend.inSegment(email)) return "present"
  if (!dryRun) await resend.addToSegment(email)
  return "added"
}

// A fetch that keeps to Resend's rate limit for long runs such as a backfill: requests start at
// least `intervalMs` apart (Resend allows about two a second by default), and a 429 waits for
// Retry-After, or an exponential backoff, before trying again.
export function pacedFetch(
  fetcher: typeof fetch = fetch,
  {
    intervalMs = 550,
    retries = 5,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
  }: {
    intervalMs?: number
    retries?: number
    sleep?: (ms: number) => Promise<void>
    now?: () => number
  } = {},
): typeof fetch {
  let next = 0
  async function slot() {
    const wait = next - now()
    next = Math.max(next, now()) + intervalMs
    if (wait > 0) await sleep(wait)
  }
  return (async (input: string | URL | Request, init?: RequestInit) => {
    for (let attempt = 0; ; attempt++) {
      await slot()
      const response = await fetcher(input, init)
      if (response.status !== 429 || attempt >= retries) return response
      const retryAfter = Number(response.headers.get("retry-after"))
      const backoff =
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt
      next = Math.max(next, now() + backoff)
    }
  }) as typeof fetch
}

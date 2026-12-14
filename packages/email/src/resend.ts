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

export interface ResendContact {
  email: string
  unsubscribed: boolean
}

export interface ResendClient {
  subscribe(email: string): Promise<void>

  unsubscribe(email: string): Promise<void>

  remove(email: string): Promise<void>

  setTopics(email: string, topics: { id: string; subscribed: boolean }[]): Promise<void>

  getContact(email: string): Promise<ResendContact | null>

  createContact(email: string, topics?: { id: string; subscribed: boolean }[]): Promise<void>

  addToSegment(email: string): Promise<void>

  inSegment(email: string): Promise<boolean>

  segmentHasContacts(): Promise<boolean>
  createBroadcast(input: {
    name: string
    from: string
    subject: string
    html: string
    text: string

    topicId?: string
  }): Promise<string>
  sendBroadcast(id: string, scheduledAt?: string): Promise<void>
  sendEmail(input: {
    from: string
    to: string
    subject: string
    html: string
    text: string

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

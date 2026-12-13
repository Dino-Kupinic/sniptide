import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"

import { createAuth } from "@workspace/auth"
import { account, broadcastSubscription, user } from "@workspace/db/schema"
import {
  createResendClient,
  pacedFetch,
  type ResendClient,
  ResendError,
  syncContact,
} from "@workspace/email/resend"
import { eq } from "drizzle-orm"

import { backfillSegment } from "@/lib/broadcasts/backfill"
import {
  afterAccountUpdate,
  followEmailChange,
  forgetAccount,
  hasProductEmails,
  offerWelcomeOptIn,
  optInAtSignUp,
  optInAtWelcome,
  productEmailKinds,
  productEmailOffer,
  productEmailTopics,
  setProductEmails,
  setResendClientForTests,
} from "@/lib/broadcasts/subscription"
import { getConfig } from "@/lib/config"
import { getDb } from "@/lib/db"

import { hasDatabase, resetDatabase, seedUser } from "./harness"

type Call = { method: string; url: string; body?: unknown }

// A Resend stand-in that records each request and answers from a table of status codes.
function fakeFetch(statuses: Record<string, number> = {}, bodies: Record<string, unknown> = {}) {
  const calls: Call[] = []
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const key = `${method} ${url.replace("https://api.resend.com", "")}`
    const status = statuses[key] ?? 200
    const body = status < 300 ? (bodies[key] ?? { id: "bc_1" }) : { message: "nope" }
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return { calls, fetcher }
}

const config = { apiKey: "re_test", segmentId: "seg_1" }

// A Resend client whose calls do nothing unless a test overrides them.
function fakeClient(overrides: Partial<ResendClient> = {}): ResendClient {
  return {
    subscribe: async () => {},
    unsubscribe: async () => {},
    remove: async () => {},
    setTopics: async () => {},
    getContact: async () => null,
    createContact: async () => {},
    addToSegment: async () => {},
    inSegment: async () => false,
    segmentHasContacts: async () => true,
    createBroadcast: async () => "",
    sendBroadcast: async () => {},
    sendEmail: async () => {},
    ...overrides,
  }
}

describe("Resend client", () => {
  test("subscribing a new address creates the contact in the segment", async () => {
    const { calls, fetcher } = fakeFetch({ "PATCH /contacts/new%40example.com": 404 })
    await createResendClient(config, fetcher).subscribe("new@example.com")
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "PATCH https://api.resend.com/contacts/new%40example.com",
      "POST https://api.resend.com/contacts",
    ])
    expect(calls[1]?.body).toEqual({
      email: "new@example.com",
      unsubscribed: false,
      segments: [{ id: "seg_1" }],
    })
  })

  test("subscribing a known address resubscribes it and adds it to the segment", async () => {
    const { calls, fetcher } = fakeFetch()
    await createResendClient(config, fetcher).subscribe("old@example.com")
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "PATCH https://api.resend.com/contacts/old%40example.com",
      "POST https://api.resend.com/contacts/old%40example.com/segments/seg_1",
    ])
    expect(calls[0]?.body).toEqual({ unsubscribed: false })
  })

  test("unknown contacts are fine to unsubscribe or remove, and other errors surface", async () => {
    const { fetcher } = fakeFetch({
      "PATCH /contacts/gone%40example.com": 404,
      "DELETE /contacts/gone%40example.com": 404,
      "DELETE /contacts/bad%40example.com": 500,
    })
    const client = createResendClient(config, fetcher)
    await client.unsubscribe("gone@example.com")
    await client.remove("gone@example.com")
    await expect(client.remove("bad@example.com")).rejects.toBeInstanceOf(ResendError)
  })

  test("broadcasts go to the configured segment", async () => {
    const { calls, fetcher } = fakeFetch()
    const client = createResendClient(config, fetcher)
    const id = await client.createBroadcast({
      name: "n",
      from: "a@example.com",
      subject: "s",
      html: "<p>h</p>",
      text: "t",
    })
    await client.sendBroadcast(id, "tomorrow at 9am")
    expect(calls[0]?.body).toMatchObject({ segment_id: "seg_1", subject: "s" })
    expect(calls[1]).toMatchObject({
      url: "https://api.resend.com/broadcasts/bc_1/send",
      body: { scheduled_at: "tomorrow at 9am" },
    })
    expect(calls[0]?.url).toBe("https://api.resend.com/broadcasts")
  })

  test("a broadcast for a topic names it, and topics update as opt-in or opt-out", async () => {
    const { calls, fetcher } = fakeFetch()
    const client = createResendClient(config, fetcher)
    await client.createBroadcast({
      name: "n",
      from: "a@example.com",
      subject: "s",
      html: "<p>h</p>",
      text: "t",
      topicId: "top_survey",
    })
    expect(calls[0]?.body).toMatchObject({ segment_id: "seg_1", topic_id: "top_survey" })
    expect(calls[0]?.body).not.toHaveProperty("topicId")
    await client.setTopics("ada@example.com", [
      { id: "top_update", subscribed: true },
      { id: "top_survey", subscribed: false },
    ])
    expect(calls[1]).toEqual({
      method: "PATCH",
      url: "https://api.resend.com/contacts/ada%40example.com/topics",
      body: [
        { id: "top_update", subscription: "opt_in" },
        { id: "top_survey", subscription: "opt_out" },
      ],
    })
  })
})

describe("Resend contacts and the segment", () => {
  test("a new contact is created in the segment with its topics in one request", async () => {
    const { calls, fetcher } = fakeFetch()
    await createResendClient(config, fetcher).createContact("ada@example.com", [
      { id: "top_update", subscribed: true },
      { id: "top_survey", subscribed: false },
    ])
    expect(calls).toEqual([
      {
        method: "POST",
        url: "https://api.resend.com/contacts",
        body: {
          email: "ada@example.com",
          unsubscribed: false,
          segments: [{ id: "seg_1" }],
          topics: [
            { id: "top_update", subscription: "opt_in" },
            { id: "top_survey", subscription: "opt_out" },
          ],
        },
      },
    ])
  })

  test("lookups read the contact, its segments and whether the segment is empty", async () => {
    const { calls, fetcher } = fakeFetch(
      { "GET /contacts/gone%40example.com": 404 },
      {
        "GET /contacts/ada%40example.com": { email: "Ada@Example.com", unsubscribed: true },
        "GET /contacts/ada%40example.com/segments?limit=100": { data: [{ id: "seg_1" }] },
        "GET /contacts?segment_id=seg_1&limit=1": { object: "list", data: [] },
      },
    )
    const client = createResendClient(config, fetcher)
    expect(await client.getContact("gone@example.com")).toBeNull()
    expect(await client.getContact("ada@example.com")).toEqual({
      email: "ada@example.com",
      unsubscribed: true,
    })
    expect(await client.inSegment("ada@example.com")).toBe(true)
    expect(await client.segmentHasContacts()).toBe(false)
    expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "GET", "GET"])
  })

  test("syncing creates, joins or leaves a contact alone, and a dry run only reads", async () => {
    const writes: string[] = []
    const contacts: Record<string, { unsubscribed: boolean; inSegment: boolean }> = {
      "known@example.com": { unsubscribed: false, inSegment: false },
      "member@example.com": { unsubscribed: false, inSegment: true },
      "left@example.com": { unsubscribed: true, inSegment: true },
    }
    const resend = fakeClient({
      getContact: async (email) =>
        contacts[email] ? { email, unsubscribed: contacts[email].unsubscribed } : null,
      inSegment: async (email) => contacts[email]?.inSegment ?? false,
      createContact: async (email) => {
        writes.push(`create ${email}`)
      },
      addToSegment: async (email) => {
        writes.push(`add ${email}`)
      },
    })
    const topics = [{ id: "top_update", subscribed: true }]
    const run = (email: string, dryRun = false) => syncContact(resend, email, topics, { dryRun })
    expect(await run("new@example.com", true)).toBe("created")
    expect(await run("known@example.com", true)).toBe("added")
    expect(writes).toEqual([])
    expect(await run("new@example.com")).toBe("created")
    expect(await run("known@example.com")).toBe("added")
    expect(await run("member@example.com")).toBe("present")
    expect(await run("left@example.com")).toBe("unsubscribed")
    expect(writes).toEqual(["create new@example.com", "add known@example.com"])
  })

  test("the paced fetch spaces requests and waits out a 429", async () => {
    let clock = 0
    const waits: number[] = []
    const responses = [
      new Response("{}", { status: 429, headers: { "retry-after": "2" } }),
      new Response("{}", { status: 429 }),
      new Response("{}", { status: 200 }),
      new Response("{}", { status: 200 }),
    ]
    const paced = pacedFetch(
      (async () => responses.shift() as Response) as unknown as typeof fetch,
      {
        intervalMs: 500,
        now: () => clock,
        sleep: async (ms) => {
          waits.push(ms)
          clock += ms
        },
      },
    )
    expect((await paced("https://api.resend.com/contacts")).status).toBe(200)
    expect((await paced("https://api.resend.com/contacts")).status).toBe(200)
    // Retry-After of 2 seconds, then a 2 second backoff for the second try, then the spacing.
    expect(waits).toEqual([2000, 2000, 500])
  })

  test("the paced fetch gives up on a 429 after its retries", async () => {
    const paced = pacedFetch(
      (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch,
      {
        retries: 2,
        sleep: async () => {},
      },
    )
    expect((await paced("https://api.resend.com/contacts")).status).toBe(429)
  })
})

describe("topic configuration", () => {
  const base = { RESEND_API_KEY: "re_test", RESEND_SEGMENT_ID: "seg_1" }

  test("the three topics are set together or not at all", () => {
    expect(getConfig(base).broadcasts?.topics).toBeUndefined()
    expect(
      getConfig({
        ...base,
        RESEND_TOPIC_UPDATES: "a",
        RESEND_TOPIC_SURVEYS: "b",
        RESEND_TOPIC_GUIDES: "c",
      }).broadcasts?.topics,
    ).toEqual({ update: "a", survey: "b", guide: "c" })
    expect(() => getConfig({ ...base, RESEND_TOPIC_UPDATES: "a" })).toThrow(/RESEND_TOPIC_SURVEYS/)
  })
})

const describeDb = hasDatabase ? describe : describe.skip

describeDb("product update subscriptions", () => {
  let original: Record<string, string | undefined>
  let actions: string[]
  // What the fake Resend knows, by address.
  let contacts: Map<string, { unsubscribed: boolean; inSegment: boolean }>
  let fake: ResendClient
  beforeEach(async () => {
    await resetDatabase()
    original = Object.fromEntries(
      [
        "RESEND_API_KEY",
        "RESEND_SEGMENT_ID",
        "RESEND_TOPIC_UPDATES",
        "RESEND_TOPIC_SURVEYS",
        "RESEND_TOPIC_GUIDES",
      ].map((key) => [key, process.env[key]]),
    )
    for (const key of ["RESEND_TOPIC_UPDATES", "RESEND_TOPIC_SURVEYS", "RESEND_TOPIC_GUIDES"])
      delete process.env[key]
    process.env.RESEND_API_KEY = "re_test"
    process.env.RESEND_SEGMENT_ID = "seg_1"
    actions = []
    contacts = new Map()
    fake = fakeClient({
      subscribe: async (email) => {
        actions.push(`subscribe ${email}`)
      },
      unsubscribe: async (email) => {
        actions.push(`unsubscribe ${email}`)
      },
      remove: async (email) => {
        actions.push(`remove ${email}`)
      },
      setTopics: async (email, topics) => {
        const on = topics.filter((topic) => topic.subscribed).map((topic) => topic.id)
        actions.push(`topics ${email} ${on.join(",") || "none"}`)
      },
      getContact: async (email) => {
        actions.push(`get ${email}`)
        const known = contacts.get(email)
        return known ? { email, unsubscribed: known.unsubscribed } : null
      },
      inSegment: async (email) => contacts.get(email)?.inSegment ?? false,
      createContact: async (email, topics = []) => {
        const on = topics.filter((topic) => topic.subscribed).map((topic) => topic.id)
        actions.push(`create ${email} ${on.join(",") || "none"}`)
        contacts.set(email, { unsubscribed: false, inSegment: true })
      },
      addToSegment: async (email) => {
        actions.push(`add ${email}`)
        const known = contacts.get(email)
        if (known) known.inSegment = true
      },
    })
    setResendClientForTests(fake)
  })
  afterEach(() => {
    setResendClientForTests(undefined)
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  afterAll(resetDatabase)

  const verify = (id: string) =>
    getDb().update(user).set({ emailVerified: true }).where(eq(user.id, id))

  test("only a verified address can turn product updates on", async () => {
    await seedUser("ada")
    expect(await setProductEmails("ada", true)).toMatchObject({ ok: false })
    expect(actions).toEqual([])
    await verify("ada")
    expect(await setProductEmails("ada", true)).toEqual({ ok: true })
    expect(await hasProductEmails("ada")).toBe(true)
    expect(await setProductEmails("ada", false)).toEqual({ ok: true })
    expect(await hasProductEmails("ada")).toBe(false)
    expect(actions).toEqual(["subscribe ada@example.com", "unsubscribe ada@example.com"])
  })

  test("the contact follows an email change and goes with the account", async () => {
    await seedUser("ada")
    await verify("ada")
    await setProductEmails("ada", true)
    await getDb().update(user).set({ email: "ada@new.example.com" }).where(eq(user.id, "ada"))
    await followEmailChange({ id: "ada", email: "ada@new.example.com" })
    await followEmailChange({ id: "ada", email: "ada@new.example.com" })
    const [row] = await getDb()
      .select()
      .from(broadcastSubscription)
      .where(eq(broadcastSubscription.userId, "ada"))
    expect(row?.email).toBe("ada@new.example.com")
    await forgetAccount({ id: "ada" })
    // Accounts that never opted in cost no request.
    await seedUser("bob")
    await followEmailChange({ id: "bob", email: "bob@example.com" })
    await forgetAccount({ id: "bob" })
    expect(actions).toEqual([
      "subscribe ada@example.com",
      "subscribe ada@new.example.com",
      "remove ada@example.com",
      "remove ada@new.example.com",
    ])
  })

  test("with topics configured, each kind is its own switch and syncs to Resend", async () => {
    process.env.RESEND_TOPIC_UPDATES = "top_update"
    process.env.RESEND_TOPIC_SURVEYS = "top_survey"
    process.env.RESEND_TOPIC_GUIDES = "top_guide"
    expect(productEmailKinds()).toEqual(["update", "survey", "guide"])
    await seedUser("ada")
    await verify("ada")
    expect(await setProductEmails("ada", true, "survey")).toEqual({ ok: true })
    expect(await setProductEmails("ada", true, "guide")).toEqual({ ok: true })
    expect(await productEmailTopics("ada")).toEqual(["survey", "guide"])
    expect(await setProductEmails("ada", false, "survey")).toEqual({ ok: true })
    expect(await productEmailTopics("ada")).toEqual(["guide"])
    // Turning off the last kind unsubscribes the contact.
    expect(await setProductEmails("ada", false, "guide")).toEqual({ ok: true })
    expect(await hasProductEmails("ada")).toBe(false)
    expect(actions).toEqual([
      "subscribe ada@example.com",
      "topics ada@example.com top_survey",
      "subscribe ada@example.com",
      "topics ada@example.com top_survey,top_guide",
      "subscribe ada@example.com",
      "topics ada@example.com top_guide",
      "unsubscribe ada@example.com",
    ])
  })

  test("without topics only product updates are offered", async () => {
    expect(productEmailKinds()).toEqual(["update"])
    await seedUser("ada")
    await verify("ada")
    expect(await setProductEmails("ada", true, "survey")).toMatchObject({ ok: false })
    expect(await setProductEmails("ada", true)).toEqual({ ok: true })
    expect(await productEmailTopics("ada")).toEqual(["update"])
    expect(actions).toEqual(["subscribe ada@example.com"])
  })

  test("a failed Resend call leaves the switch where it was", async () => {
    await seedUser("ada")
    await verify("ada")
    setResendClientForTests({
      ...createResendClient(
        config,
        fakeFetch({ "PATCH /contacts/ada%40example.com": 500 }).fetcher,
      ),
    })
    expect(await setProductEmails("ada", true)).toMatchObject({ ok: false })
    expect(await hasProductEmails("ada")).toBe(false)
  })

  test("Better Auth reports email changes and deletions to the app", async () => {
    const seen: string[] = []
    const auth = createAuth({
      db: getDb(),
      secret: "test-secret-that-is-long-enough-for-better-auth",
      baseURL: "http://localhost:3000",
      rateLimitEnabled: false,
      afterUserUpdate: async ({ email }) => {
        seen.push(`updated ${email}`)
      },
      beforeUserDelete: async ({ email }) => {
        seen.push(`deleting ${email}`)
      },
    })
    const { user: created } = await auth.api.signUpEmail({
      body: { name: "Ada", email: "ada@example.com", password: "a-long-password-123" },
    })
    const context = await auth.$context
    await context.internalAdapter.updateUser(created.id, { email: "ada@new.example.com" })
    await context.internalAdapter.deleteUser(created.id)
    expect(seen).toContain("updated ada@new.example.com")
    expect(seen.at(-1)).toBe("deleting ada@new.example.com")
  })

  test("a sign-up opt-in waits for a verified address, then reaches the segment once", async () => {
    process.env.RESEND_TOPIC_UPDATES = "top_update"
    process.env.RESEND_TOPIC_SURVEYS = "top_survey"
    process.env.RESEND_TOPIC_GUIDES = "top_guide"
    await seedUser("ada")
    await optInAtSignUp({ id: "ada", email: "ada@example.com", emailVerified: false })
    expect(await productEmailTopics("ada")).toEqual(["update", "survey"])
    expect(actions).toEqual([])
    await verify("ada")
    await afterAccountUpdate({ id: "ada", email: "ada@example.com" })
    // Later account changes, such as saved preferences, cost no Resend request.
    await afterAccountUpdate({ id: "ada", email: "ada@example.com" })
    expect(actions).toEqual(["get ada@example.com", "create ada@example.com top_update,top_survey"])
    const [row] = await getDb()
      .select()
      .from(broadcastSubscription)
      .where(eq(broadcastSubscription.userId, "ada"))
    expect(row?.syncedAt).toBeInstanceOf(Date)
  })

  test("a verified sign-up syncs at once, but an address unsubscribed at Resend stays out", async () => {
    await seedUser("ada")
    await verify("ada")
    contacts.set("ada@example.com", { unsubscribed: true, inSegment: true })
    await optInAtSignUp({ id: "ada", email: "ada@example.com", emailVerified: true })
    // The Resend calls run after the sign-up returns.
    for (let tries = 0; tries < 50 && (await hasProductEmails("ada")); tries++)
      await new Promise((resolve) => setTimeout(resolve, 20))
    expect(actions).toEqual(["get ada@example.com"])
    expect(await hasProductEmails("ada")).toBe(false)
  })

  test("the opt-in box names surveys only when the survey topic exists", () => {
    expect(productEmailOffer()).toBe("updates")
    process.env.RESEND_TOPIC_UPDATES = "top_update"
    process.env.RESEND_TOPIC_SURVEYS = "top_survey"
    process.env.RESEND_TOPIC_GUIDES = "top_guide"
    expect(productEmailOffer()).toBe("updatesAndSurveys")
  })

  test("the welcome wizard offers the box once, to GitHub and Google sign-ups only", async () => {
    process.env.RESEND_TOPIC_UPDATES = "top_update"
    process.env.RESEND_TOPIC_SURVEYS = "top_survey"
    process.env.RESEND_TOPIC_GUIDES = "top_guide"
    const withAccount = (userId: string, providerId: string) =>
      getDb()
        .insert(account)
        .values({ id: `${userId}-${providerId}`, accountId: userId, providerId, userId })
    // GitHub sign-up: verified, no password.
    await seedUser("ada")
    await verify("ada")
    await withAccount("ada", "github")
    // Email sign-up: saw the box on the sign-up form.
    await seedUser("bob")
    await verify("bob")
    await withAccount("bob", "credential")
    expect(await offerWelcomeOptIn("ada")).toBe(true)
    expect(await offerWelcomeOptIn("bob")).toBe(false)

    await optInAtWelcome("ada")
    await optInAtWelcome("bob")
    expect(await productEmailTopics("ada")).toEqual(["update", "survey"])
    expect(await hasProductEmails("bob")).toBe(false)
    expect(actions).toEqual(["get ada@example.com", "create ada@example.com top_update,top_survey"])
    // Once subscribed, the box isn't offered again and a second press costs nothing.
    expect(await offerWelcomeOptIn("ada")).toBe(false)
    await optInAtWelcome("ada")
    expect(actions).toHaveLength(2)
  })

  test("the backfill counts in a dry run, writes once and is safe to repeat", async () => {
    const topicIds = { update: "top_update", survey: "top_survey", guide: "top_guide" }
    for (const id of ["ada", "bob", "cy", "dee"]) await seedUser(id)
    for (const id of ["ada", "bob", "cy"]) await verify(id)
    await getDb()
      .insert(broadcastSubscription)
      .values([
        { userId: "ada", email: "ada@example.com", topics: ["update", "guide"] },
        { userId: "bob", email: "bob@old.example.com", topics: ["update"] },
        { userId: "cy", email: "cy@example.com", topics: ["update"] },
        { userId: "dee", email: "dee@example.com", topics: ["update"] },
      ])
    contacts.set("bob@example.com", { unsubscribed: false, inSegment: false })
    contacts.set("cy@example.com", { unsubscribed: true, inSegment: false })
    const resend = fake
    const run = (dryRun: boolean) => backfillSegment({ db: getDb(), resend, topicIds, dryRun })

    const dry = await run(true)
    expect(dry).toEqual({
      subscriptions: 4,
      unverified: 1,
      created: 1,
      added: 1,
      present: 0,
      unsubscribed: 1,
      failed: 0,
    })
    expect(actions.filter((action) => !action.startsWith("get"))).toEqual([])

    expect(await run(false)).toEqual(dry)
    expect(actions.filter((action) => !action.startsWith("get"))).toEqual([
      "create ada@example.com top_update,top_guide",
      "add bob@example.com",
    ])
    const rows = await getDb().select().from(broadcastSubscription)
    expect(rows.find((row) => row.userId === "bob")?.email).toBe("bob@example.com")
    expect(rows.find((row) => row.userId === "ada")?.syncedAt).toBeInstanceOf(Date)
    expect(rows.find((row) => row.userId === "dee")?.syncedAt).toBeNull()
    expect(rows.some((row) => row.userId === "cy")).toBe(false)

    actions = []
    expect(await run(false)).toMatchObject({ created: 0, added: 0, present: 2, failed: 0 })
    expect(actions.filter((action) => !action.startsWith("get"))).toEqual([])
  })

  test("a backfill failure counts and the rest carry on", async () => {
    for (const id of ["ada", "bob"]) {
      await seedUser(id)
      await verify(id)
    }
    await getDb()
      .insert(broadcastSubscription)
      .values([
        { userId: "ada", email: "ada@example.com" },
        { userId: "bob", email: "bob@example.com" },
      ])
    const failed: string[] = []
    const report = await backfillSegment({
      db: getDb(),
      resend: fakeClient({
        getContact: async (email) => {
          if (email === "ada@example.com") throw new ResendError(500, "down")
          return null
        },
      }),
      topicIds: undefined,
      dryRun: false,
      onError: (userId) => {
        failed.push(userId)
      },
    })
    expect(report).toMatchObject({ created: 1, failed: 1 })
    expect(failed).toEqual(["ada"])
  })

  test("Better Auth hands a ticked sign-up box to the app", async () => {
    const optedIn: string[] = []
    const auth = createAuth({
      db: getDb(),
      secret: "test-secret-that-is-long-enough-for-better-auth",
      baseURL: "http://localhost:3000",
      rateLimitEnabled: false,
      optInAtSignUp: async ({ email }) => {
        optedIn.push(email)
      },
    })
    await auth.api.signUpEmail({
      body: { name: "Ada", email: "ada@example.com", password: "a-long-password-123" },
    })
    // The form sends the box as an extra field, which Better Auth's types don't list.
    const ticked = { productEmails: true }
    await auth.api.signUpEmail({
      body: { name: "Bob", email: "bob@example.com", password: "a-long-password-123", ...ticked },
    })
    expect(optedIn).toEqual(["bob@example.com"])
  })
})

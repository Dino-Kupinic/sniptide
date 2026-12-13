import { afterAll, beforeEach, describe, expect, test } from "bun:test"

import { paste, pasteFile, pasteShare, user } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { restoreCollection } from "@/lib/collections/actions"
import { getDb } from "@/lib/db"
import {
  getPaste,
  moveCustomLinks,
  readSharedPaste,
  restorePaste,
  revealSharedPaste,
} from "@/lib/pastes/store"

import { hasDatabase, pasteRow, resetDatabase, seedPaste, seedUser, signInAs } from "./harness"

// Rules the code relies on without stating them. Each test is the counterexample that broke one,
// or the database constraint that now holds it.

async function refuses(write: PromiseLike<unknown>) {
  let refused = false
  try {
    await write
  } catch {
    refused = true
  }
  expect(refused).toBe(true)
}

const describeDb = hasDatabase ? describe : describe.skip
describeDb("implicit invariants", () => {
  afterAll(resetDatabase)
  beforeEach(async () => {
    await resetDatabase()
    await seedUser("owner")
    await seedUser("invitee")
    await seedUser("stranger")
  })

  test("a restored burned paste comes back for its owner only", async () => {
    const { id } = await seedPaste({ slug: "burn", owner: "owner", burnAfterRead: true })
    await getDb().insert(pasteShare).values({ pasteId: id, userId: "invitee", access: "view" })
    signInAs("stranger")
    expect((await revealSharedPaste("burn")).status).toBe("ok")

    signInAs("owner")
    expect(await restorePaste("burn")).toBe(true)
    expect(await pasteRow("burn")).toMatchObject({
      visibility: "private",
      burnAfterRead: false,
      burnedAt: null,
      deletedAt: null,
    })

    // The invite made for the single read doesn't reopen what that read used up.
    signInAs("invitee")
    expect(await getPaste("burn")).toBeNull()
    expect((await readSharedPaste("burn")).status).toBe("missing")
    signInAs("owner")
    expect(await getPaste("burn")).not.toBeNull()
  })

  test("restoring a trashed paste that isn't burned keeps its invites", async () => {
    const { id } = await seedPaste({ slug: "kept", owner: "owner", deletedAt: new Date() })
    await getDb().insert(pasteShare).values({ pasteId: id, userId: "invitee", access: "view" })
    signInAs("owner")
    expect(await restorePaste("kept")).toBe(true)
    signInAs("invitee")
    expect(await getPaste("kept")).not.toBeNull()
  })

  test("custom links follow the handle stored on the account, not the one a session remembers", async () => {
    // Two tabs renamed alice to bob and to carol. Both sessions remembered alice, so the second
    // rename found nothing under @alice and left the links under @bob, a handle anyone may claim.
    await getDb().update(user).set({ username: "carol" }).where(eq(user.id, "owner"))
    await seedPaste({ slug: "@bob/deploy", owner: "owner" })
    await seedPaste({ slug: "@alice/notes", owner: "owner" })
    await seedPaste({ slug: "Ab3xY9qr", owner: "owner" })
    await seedPaste({ slug: "@bob/theirs", owner: "stranger" })

    expect(await moveCustomLinks("owner")).toBe(2)
    expect(await pasteRow("@carol/deploy")).toBeDefined()
    expect(await pasteRow("@carol/notes")).toBeDefined()
    expect(await pasteRow("Ab3xY9qr")).toBeDefined()
    expect(await pasteRow("@bob/theirs")).toMatchObject({ ownerId: "stranger" })
    expect(await moveCustomLinks("owner")).toBe(0)
  })

  test("a restored collection keeps a link the API can address", async () => {
    signInAs("owner")
    const snapshot = {
      slug: "Not A/Slug",
      name: "Notes",
      icon: "square" as const,
      hue: "blue" as const,
      createdAt: Date.now(),
      pastes: [],
    }
    expect(await restoreCollection(snapshot)).toMatchObject({ ok: false })
    expect(await restoreCollection({ ...snapshot, slug: "a".repeat(41) })).toMatchObject({
      ok: false,
    })
    expect(await restoreCollection({ ...snapshot, slug: "notes-2" })).toEqual({ ok: true })
  })

  test("the database refuses a burned paste outside the trash", async () => {
    const { id } = await seedPaste({ slug: "x", owner: "owner" })
    await refuses(getDb().update(paste).set({ burnedAt: new Date() }).where(eq(paste.id, id)))
  })

  test("the database refuses a public encrypted paste", async () => {
    const { id } = await seedPaste({ slug: "x", owner: "owner", visibility: "unlisted" })
    await getDb()
      .update(paste)
      .set({ encryptionKeyId: "k".repeat(16) })
      .where(eq(paste.id, id))
    await refuses(getDb().update(paste).set({ visibility: "public" }).where(eq(paste.id, id)))
  })

  test("the database refuses a half-recorded or allowed legal hold", async () => {
    const { id } = await seedPaste({ slug: "x", owner: "owner" })
    await refuses(
      getDb()
        .update(paste)
        .set({ legalHoldCase: crypto.randomUUID(), legalHoldAt: null })
        .where(eq(paste.id, id)),
    )
    await refuses(
      getDb()
        .update(paste)
        .set({ legalHoldCase: crypto.randomUUID(), legalHoldAt: new Date() })
        .where(eq(paste.id, id)),
    )
  })

  test("the database refuses a line range that ends before it starts", async () => {
    const { id } = await seedPaste({ slug: "x", owner: "owner" })
    await refuses(
      getDb().update(pasteFile).set({ startLine: 5, endLine: 2 }).where(eq(pasteFile.pasteId, id)),
    )
    await refuses(
      getDb()
        .update(pasteFile)
        .set({ startLine: 5, endLine: null })
        .where(eq(pasteFile.pasteId, id)),
    )
  })
})

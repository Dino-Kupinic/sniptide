import { afterAll, beforeEach, describe, expect, test } from "bun:test"

import { POST as revealRoute } from "@/app/[slug]/reveal/route"
import { sharingSchema } from "@/lib/pastes/action-helpers"
import { readEmbedPaste, readSharedPaste, updateSharing } from "@/lib/pastes/store"

import { hasDatabase, pasteRow, resetDatabase, seedPaste, seedUser, signInAs } from "./harness"

const describeDb = hasDatabase ? describe : describe.skip

const params = (slug: string) => ({ params: Promise.resolve({ slug }) }) as never

async function sharedView(slug: string) {
  const read = await readSharedPaste(slug)
  return read.status === "ok" ? read.paste.markdownView : read.status
}

test("sharing input accepts only the two markdown views", () => {
  expect(sharingSchema.parse({ markdownView: "source" })).toEqual({ markdownView: "source" })
  expect(sharingSchema.parse({ markdownView: "rendered" })).toEqual({ markdownView: "rendered" })
  expect(sharingSchema.safeParse({ markdownView: "preview" }).success).toBe(false)
})

describeDb("markdown view", () => {
  afterAll(resetDatabase)
  beforeEach(async () => {
    await resetDatabase()
    await seedUser("owner")
    await seedUser("other")
    await seedPaste({ slug: "notes", owner: "owner", visibility: "public", language: "markdown" })
    await seedPaste({
      slug: "burnnotes",
      owner: "owner",
      burnAfterRead: true,
      language: "markdown",
    })
  })

  test("a new paste opens rendered", async () => {
    expect((await pasteRow("notes"))?.markdownView).toBe("rendered")
    signInAs(null)
    expect(await sharedView("notes")).toBe("rendered")
  })

  test("the owner's choice reaches the share page, embed and reveal", async () => {
    signInAs("owner")
    await updateSharing("notes", { markdownView: "source" })
    await updateSharing("burnnotes", { markdownView: "source" })

    signInAs(null)
    expect(await sharedView("notes")).toBe("source")
    expect((await readEmbedPaste("notes"))?.markdownView).toBe("source")

    const response = await revealRoute(
      new Request("http://x/burnnotes/reveal", { method: "POST" }),
      params("burnnotes"),
    )
    expect((await response.json()).markdownView).toBe("source")
  })

  test("only the owner can change it", async () => {
    signInAs("other")
    await updateSharing("notes", { markdownView: "source" }).catch(() => null)
    expect((await pasteRow("notes"))?.markdownView).toBe("rendered")
  })
})

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import path from "node:path"

import { migrateDb } from "@workspace/db/migrate"
import { broadcast, broadcastImage } from "@workspace/db/schema"
import { eq } from "drizzle-orm"

import { type BroadcastContent, fitImages, renderBroadcastEmail } from "@/lib/compose"
import { getDb } from "@/lib/db"
import { imageInfo, MAX_IMAGE_BYTES, publicImageUrl, storeImage } from "@/lib/images"
import { createDraft, deleteDraft } from "@/lib/store"
import { altFromName } from "@/lib/upload-image"

const testDatabaseUrl = process.env.TEST_DATABASE_URL
if (testDatabaseUrl && !/\/[A-Za-z0-9_-]+_test(\?.*)?$/.test(testDatabaseUrl))
  throw new Error("TEST_DATABASE_URL must name a database ending in _test.")
if (testDatabaseUrl) process.env.DATABASE_URL = testDatabaseUrl
const describeDb = testDatabaseUrl ? describe : describe.skip

// The smallest headers each format needs for imageInfo to read its size.
function png(width: number, height: number) {
  const bytes = new Uint8Array(33)
  const view = new DataView(bytes.buffer)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

function gif(width: number, height: number) {
  const bytes = new Uint8Array(13)
  bytes.set(Array.from("GIF89a", (char) => char.charCodeAt(0)))
  const view = new DataView(bytes.buffer)
  view.setUint16(6, width, true)
  view.setUint16(8, height, true)
  return bytes
}

function jpeg(width: number, height: number) {
  // SOI, an APP0 segment to skip, then a baseline start-of-frame.
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x03,
    0x01,
    0x22,
    0x00,
  ])
}

describe("email images", () => {
  test("the type and size come from the file's bytes", () => {
    expect(imageInfo(png(1400, 900))).toEqual({ type: "image/png", width: 1400, height: 900 })
    expect(imageInfo(gif(320, 240))).toEqual({ type: "image/gif", width: 320, height: 240 })
    expect(imageInfo(jpeg(1200, 675))).toEqual({ type: "image/jpeg", width: 1200, height: 675 })
  })

  test("other files and impossible sizes are refused", () => {
    expect(imageInfo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe(
      null,
    )
    expect(
      imageInfo(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])),
    ).toBe(null)
    expect(imageInfo(png(0, 10))).toBe(null)
    expect(imageInfo(png(20_000, 10))).toBe(null)
    expect(imageInfo(new Uint8Array())).toBe(null)
  })

  test("the public address names the image and its size on the app", () => {
    expect(
      publicImageUrl("https://app.example.com", {
        id: "a".repeat(22),
        contentType: "image/jpeg",
        width: 1200,
        height: 675,
      }),
    ).toBe(`https://app.example.com/api/email-images/${"a".repeat(22)}-1200x675.jpg`)
  })

  test("uploaded images get a width attribute no wider than the text column", () => {
    const wide = `<img src="https://app.example.com/api/email-images/${"a".repeat(22)}-1200x675.png" alt="Editor">`
    const narrow = `<img src="https://app.example.com/api/email-images/${"b".repeat(22)}-320x240.gif" alt="">`
    expect(fitImages(wide)).toContain('<img width="552" src=')
    expect(fitImages(narrow)).toContain('<img width="320" src=')
    // Images from elsewhere and images that already have a width stay as written.
    expect(fitImages('<img src="https://example.com/a.png">')).toBe(
      '<img src="https://example.com/a.png">',
    )
    expect(fitImages('<img width="100%" src="https://x.test/a-10x10.png">')).toBe(
      '<img width="100%" src="https://x.test/a-10x10.png">',
    )
  })

  test("an image in the Markdown body renders with its alt text and width", async () => {
    const url = `https://app.example.com/api/email-images/${"c".repeat(22)}-1200x675.png`
    const content: BroadcastContent = {
      kind: "guide",
      details: {},
      subject: "Pin a paste",
      preview: "",
      label: "Guide",
      imageUrl: null,
      body: `Start here.\n\n![The pin button in the paste header](${url})`,
    }
    const { html } = await renderBroadcastEmail({
      content,
      date: new Date("2026-11-30T09:00:00Z"),
      appUrl: "https://app.example.com",
    })
    expect(html).toMatch(
      new RegExp(`<img width="552" src="${url}" alt="The pin button in the paste header"`),
    )
  })

  test("the starting alt text is the file name without its extension", () => {
    expect(altFromName("editor-dark_mode.png")).toBe("editor dark mode")
    expect(altFromName("[draft].jpeg")).toBe("draft")
    expect(altFromName(".png")).toBe("Image")
  })
})

describeDb("storing email images", () => {
  const original = { APP_URL: process.env.APP_URL, ADMIN_PASSWORD: process.env.ADMIN_PASSWORD }
  const env = {
    APP_URL: "https://app.example.com",
    ADMIN_PASSWORD: "a-long-operator-password",
    RESEND_API_KEY: "re_test",
    RESEND_SEGMENT_ID: "seg_1",
    RESEND_TOPIC_UPDATES: "top_update",
    RESEND_TOPIC_SURVEYS: "top_survey",
    RESEND_TOPIC_GUIDES: "top_guide",
    BROADCAST_FROM: "Sniptide <updates@example.com>",
    BROADCAST_TEST_TO: "writer@example.com",
  }

  beforeAll(async () => {
    Object.assign(process.env, env)
    await migrateDb(getDb(), path.join(import.meta.dir, "../../../packages/db/migrations"))
  })

  beforeEach(async () => {
    Object.assign(process.env, env)
    await getDb().delete(broadcast)
  })

  afterAll(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  test("an image for a draft is stored and gets its public address", async () => {
    const id = await createDraft("update")
    const result = await storeImage(id, png(1400, 900))
    if (!result.ok) throw new Error(result.error)
    expect(result.width).toBe(1400)
    expect(result.url).toMatch(
      /^https:\/\/app\.example\.com\/api\/email-images\/[A-Za-z0-9_-]{22}-1400x900\.png$/,
    )
    const [row] = await getDb()
      .select()
      .from(broadcastImage)
      .where(eq(broadcastImage.broadcastId, id))
    expect(row?.contentType).toBe("image/png")
    expect(row?.bytes.byteLength).toBe(33)
  })

  test("sent emails, missing drafts, large files and other types are refused", async () => {
    const id = await createDraft("update")
    expect(await storeImage(id, new TextEncoder().encode("hello"))).toEqual({
      ok: false,
      error: "unsupported",
    })
    expect(await storeImage(id, new Uint8Array(MAX_IMAGE_BYTES + 1))).toEqual({
      ok: false,
      error: "tooLarge",
    })
    expect(await storeImage("missing", png(10, 10))).toEqual({ ok: false, error: "notFound" })
    await getDb().update(broadcast).set({ sentAt: new Date() }).where(eq(broadcast.id, id))
    expect(await storeImage(id, png(10, 10))).toEqual({ ok: false, error: "alreadySent" })
  })

  test("deleting a draft deletes its images", async () => {
    const id = await createDraft("guide")
    await storeImage(id, png(10, 10))
    expect(await deleteDraft(id)).toBe(true)
    expect(await getDb().select().from(broadcastImage)).toHaveLength(0)
  })
})

import { beforeAll, beforeEach, describe, expect, test } from "bun:test"

import { broadcast, broadcastImage } from "@workspace/db/schema"

import { GET } from "@/app/api/email-images/[file]/route"
import { getDb } from "@/lib/db"

import { hasDatabase, migrate, resetDatabase } from "./harness"

// Images in emails from the admin app: public, cacheable for a year and served only at the
// address the admin app hands out.

const describeDb = hasDatabase ? describe : describe.skip
const id = `${"A".repeat(21)}b`
const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

function get(file: string) {
  return GET(new Request(`https://app.example.com/api/email-images/${file}`), {
    params: Promise.resolve({ file }),
  })
}

describeDb("email images", () => {
  beforeAll(migrate)

  beforeEach(async () => {
    await resetDatabase()
    await getDb().insert(broadcast).values({ id: "bc_1" })
    await getDb().insert(broadcastImage).values({
      id,
      broadcastId: "bc_1",
      contentType: "image/png",
      width: 1200,
      height: 675,
      bytes,
    })
  })

  test("an uploaded image is public and cached for a year", async () => {
    const response = await get(`${id}-1200x675.png`)
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin")
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true)
  })

  test("a wrong extension, an unknown id or a malformed name is not found", async () => {
    expect((await get(`${id}-1200x675.gif`)).status).toBe(404)
    expect((await get(`${"z".repeat(22)}-1200x675.png`)).status).toBe(404)
    expect((await get(`${id}.png`)).status).toBe(404)
    expect((await get("../secret")).status).toBe(404)
  })
})

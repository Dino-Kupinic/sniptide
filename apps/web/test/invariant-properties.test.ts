import { expect, test } from "bun:test"

import { isValidUsername } from "@workspace/auth/username"
import fc from "fast-check"

import { slugify } from "@/lib/collections/store"
import { isLive, pasteState, restoredFields } from "@/lib/pastes/lifecycle"
import {
  customLink,
  customLinkName,
  isCustomLink,
  randomSlug,
  resolveExpiry,
  routeSegment,
  slugFromRoute,
} from "@/lib/pastes/links"

// Property tests for rules the paste and collection code relies on without stating them. Each
// property runs on generated inputs, so a counterexample is the smallest input fast-check finds.

const date = fc.option(fc.date({ min: new Date(0), max: new Date(4e12), noInvalidDate: true }), {
  nil: null,
})
const lifecycle = fc.record({ deletedAt: date, burnedAt: date, expiresAt: date })
const handle = fc.stringMatching(/^[a-z0-9_-]{3,30}$/)
const linkName = fc.stringMatching(/^[A-Za-z0-9_-]{1,40}$/)

test("every paste is in exactly one lifecycle state, and live means exactly that state", () => {
  fc.assert(
    fc.property(lifecycle, fc.integer({ min: 0, max: 4e12 }), (row, now) => {
      const state = pasteState(row, now)
      expect(["live", "expired", "trashed", "burned"]).toContain(state)
      expect(isLive(row, now)).toBe(state === "live")
      if (row.deletedAt) expect(state === "trashed" || state === "burned").toBe(true)
    }),
  )
})

test("Restore takes any paste out of the trash, and a burned one comes back private without burn", () => {
  fc.assert(
    fc.property(
      lifecycle,
      fc.constantFrom("public", "unlisted", "private"),
      fc.boolean(),
      fc.integer({ min: 0, max: 4e12 }),
      (row, visibility, burnAfterRead, now) => {
        const restored = { visibility, burnAfterRead, ...row, ...restoredFields(row) }
        expect(["live", "expired"]).toContain(pasteState(restored, now))
        if (row.burnedAt) {
          expect(restored).toMatchObject({ burnedAt: null, burnAfterRead: false })
          expect(restored.visibility).toBe("private")
        } else {
          expect(restored.burnedAt).toBe(row.burnedAt)
          expect(restored.visibility).toBe(visibility)
        }
      },
    ),
  )
})

test("a generated slug can never be mistaken for a custom link or an internal route", () => {
  fc.assert(
    fc.property(fc.integer(), handle, () => {
      const slug = randomSlug()
      expect(slug).toMatch(/^[A-HJ-NP-Za-km-z2-9]{8}$/)
      expect(slugFromRoute(routeSegment(slug))).toBe(slug)
      expect(slug.startsWith("@")).toBe(false)
    }),
    { numRuns: 500 },
  )
})

test("a custom link round-trips through its route and belongs to its own handle only", () => {
  fc.assert(
    fc.property(handle, handle, linkName, (owner, other, name) => {
      const slug = customLink(owner, name)
      expect(isValidUsername(owner)).toBe(true)
      expect(isCustomLink(slug, owner)).toBe(true)
      expect(customLinkName(slug, owner)).toBe(name)
      expect(slugFromRoute(routeSegment(slug))).toBe(slug)
      if (other !== owner) expect(isCustomLink(slug, other)).toBe(false)
    }),
  )
})

test("a collection link is what the API's collection field and the restore check accept", () => {
  fc.assert(
    fc.property(fc.string({ unit: "grapheme", maxLength: 80 }), (name) => {
      const slug = slugify(name)
      expect(slug).toMatch(/^[a-z0-9-]{1,40}$/)
      expect(slug.startsWith("-") || slug.endsWith("-")).toBe(false)
      // Suffixed links (`<base>-2`) stay inside the same 40 characters.
      expect(`${slug.slice(0, 36)}-${20}`).toMatch(/^[a-z0-9-]{1,40}$/)
    }),
  )
})

test("an expiry of keep keeps the stored time, and never clears it", () => {
  fc.assert(
    fc.property(date, fc.integer({ min: 0, max: 4e12 }), (current, from) => {
      expect(resolveExpiry("keep", current, from)).toBe(current)
      expect(resolveExpiry("never", current, from)).toBeNull()
      expect(resolveExpiry("1h", current, from)?.getTime()).toBe(from + 3_600_000)
    }),
  )
})

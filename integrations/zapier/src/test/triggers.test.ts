import nock from "nock"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import zapier from "zapier-platform-core"

import { BASE_URL, PASTE_SUMMARY_SAMPLE } from "../constants.js"
import App from "../index.js"

const appTester = zapier.createAppTester(App)

describe("triggers", () => {
  beforeEach(() => {
    nock.disableNetConnect()
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  describe("new_paste", () => {
    it("fetches pastes with limit=100", async () => {
      const scope = nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ limit: "100" })
        .reply(200, {
          pastes: [PASTE_SUMMARY_SAMPLE],
          nextCursor: null,
        })

      const results = await appTester(App.triggers.new_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {},
      })

      expect(scope.isDone()).toBe(true)
      expect(results).toHaveLength(1)
      expect(results[0].id).toBe(PASTE_SUMMARY_SAMPLE.id)
      expect(results[0].url).toBe("https://sniptide.com/k7Qe2x")
    })

    it("passes optional collection filter", async () => {
      const scope = nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ limit: "100", collection: "ui" })
        .reply(200, {
          pastes: [PASTE_SUMMARY_SAMPLE],
          nextCursor: null,
        })

      const results = await appTester(App.triggers.new_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { collection: "ui" },
      })

      expect(scope.isDone()).toBe(true)
      expect(results).toHaveLength(1)
    })

    it("returns empty array on 404", async () => {
      nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ limit: "100", collection: "deleted" })
        .reply(404, { ok: false, code: "not_found", message: "Collection not found." })

      const results = await appTester(App.triggers.new_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { collection: "deleted" },
      })

      expect(results).toEqual([])
    })
  })

  describe("new_paste_in_collection", () => {
    it("queries /api/v1/pastes?collection=<slug>&limit=100 (not /collections/{slug}/pastes)", async () => {
      const scope = nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ collection: "ui", limit: "100" })
        .reply(200, {
          pastes: [PASTE_SUMMARY_SAMPLE],
          nextCursor: null,
        })

      const results = await appTester(App.triggers.new_paste_in_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { collection: "ui" },
      })

      expect(scope.isDone()).toBe(true)
      expect(results).toEqual([PASTE_SUMMARY_SAMPLE])
    })

    it("returns empty array on 404", async () => {
      nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ collection: "gone", limit: "100" })
        .reply(404, { ok: false, code: "not_found", message: "Not found" })

      const results = await appTester(App.triggers.new_paste_in_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { collection: "gone" },
      })

      expect(results).toEqual([])
    })
  })

  describe("new_collection", () => {
    it("is hidden and reverses oldest-first collections with id = slug", async () => {
      expect(App.triggers.new_collection.display.hidden).toBe(true)

      const scope = nock(BASE_URL)
        .get("/api/v1/collections")
        .reply(200, {
          collections: [
            { slug: "oldest", name: "Oldest", pasteCount: 3 },
            { slug: "middle", name: "Middle", pasteCount: 1 },
            { slug: "newest", name: "Newest", pasteCount: 0 },
          ],
        })

      const results = await appTester(App.triggers.new_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {},
      })

      expect(scope.isDone()).toBe(true)
      expect(results).toEqual([
        { id: "newest", slug: "newest", name: "Newest", pasteCount: 0 },
        { id: "middle", slug: "middle", name: "Middle", pasteCount: 1 },
        { id: "oldest", slug: "oldest", name: "Oldest", pasteCount: 3 },
      ])
    })
  })

  describe("list_collections", () => {
    it("is hidden and returns id = slug for dynamic dropdowns", async () => {
      expect(App.triggers.list_collections.display.hidden).toBe(true)

      const scope = nock(BASE_URL)
        .get("/api/v1/collections")
        .reply(200, {
          collections: [
            { slug: "ui", name: "UI Components", pasteCount: 4 },
            { slug: "auth-recipes", name: "Auth recipes", pasteCount: 2 },
          ],
        })

      const results = await appTester(App.triggers.list_collections.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {},
      })

      expect(scope.isDone()).toBe(true)
      expect(results).toEqual([
        { id: "ui", slug: "ui", name: "UI Components", pasteCount: 4 },
        { id: "auth-recipes", slug: "auth-recipes", name: "Auth recipes", pasteCount: 2 },
      ])
    })
  })
})

import nock from "nock"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import zapier from "zapier-platform-core"

import { BASE_URL, PASTE_SUMMARY_SAMPLE } from "../constants.js"
import App from "../index.js"

const appTester = zapier.createAppTester(App)

describe("searches", () => {
  beforeEach(() => {
    nock.disableNetConnect()
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  describe("find_paste", () => {
    it("searches pastes and enriches first result with content", async () => {
      const searchScope = nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ q: "Button", limit: "20", collection: "ui" })
        .reply(200, {
          pastes: [PASTE_SUMMARY_SAMPLE],
        })

      const detailScope = nock(BASE_URL)
        .get(`/api/v1/pastes/${PASTE_SUMMARY_SAMPLE.id}`)
        .reply(200, {
          paste: {
            ...PASTE_SUMMARY_SAMPLE,
            files: [
              {
                name: "button.tsx",
                language: "typescript",
                content: "export const Button = () => <button>Go</button>\n",
              },
            ],
          },
        })

      const results = await appTester(App.searches.find_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { query: "Button", collection: "ui" },
      })

      expect(searchScope.isDone()).toBe(true)
      expect(detailScope.isDone()).toBe(true)
      expect(results).toHaveLength(1)
      expect(results[0].content).toBe("export const Button = () => <button>Go</button>\n")
    })

    it("returns empty array when no pastes match", async () => {
      nock(BASE_URL)
        .get("/api/v1/pastes")
        .query({ q: "nothing", limit: "20" })
        .reply(200, { pastes: [] })

      const results = await appTester(App.searches.find_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { query: "nothing" },
      })

      expect(results).toEqual([])
    })
  })

  describe("find_collection", () => {
    const collections = [
      { slug: "auth", name: "Authentication", pasteCount: 2 },
      { slug: "auth-recipes", name: "Auth Recipes", pasteCount: 5 },
      { slug: "ui", name: "UI Helpers", pasteCount: 1 },
    ]

    it("prefers exact slug match first", async () => {
      nock(BASE_URL).get("/api/v1/collections").reply(200, { collections })

      const results = await appTester(App.searches.find_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { name: "auth" },
      })

      expect(results).toEqual([{ id: "auth", slug: "auth", name: "Authentication", pasteCount: 2 }])
    })

    it("falls back to case-insensitive exact name match", async () => {
      nock(BASE_URL).get("/api/v1/collections").reply(200, { collections })

      const results = await appTester(App.searches.find_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { name: "auth recipes" },
      })

      expect(results).toEqual([
        { id: "auth-recipes", slug: "auth-recipes", name: "Auth Recipes", pasteCount: 5 },
      ])
    })

    it("falls back to contains match", async () => {
      nock(BASE_URL).get("/api/v1/collections").reply(200, { collections })

      const results = await appTester(App.searches.find_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { name: "helper" },
      })

      expect(results).toEqual([{ id: "ui", slug: "ui", name: "UI Helpers", pasteCount: 1 }])
    })

    it("returns empty array when no collection matches", async () => {
      nock(BASE_URL).get("/api/v1/collections").reply(200, { collections })

      const results = await appTester(App.searches.find_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { name: "nonexistent" },
      })

      expect(results).toEqual([])
    })
  })
})

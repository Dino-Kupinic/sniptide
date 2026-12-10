import nock from "nock"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import zapier from "zapier-platform-core"

import { BASE_URL, buildFileName, getExtensionForLanguage } from "../constants.js"
import App from "../index.js"

const appTester = zapier.createAppTester(App)

const samplePaste = {
  id: "5f0c6a52-8a1e-4c55-9a3f-1f7d0f7c2b11",
  slug: "k7Qe2x",
  url: "https://sniptide.com/k7Qe2x",
  title: "Button",
  description: "Reusable button",
  visibility: "unlisted",
  collection: "ui",
  tags: ["react", "ui"],
  createdAt: "2026-10-13T08:02:11.000Z",
  updatedAt: "2026-10-13T08:02:11.000Z",
  expiresAt: null,
  files: [
    {
      name: "snippet.ts",
      language: "typescript",
      content: "export const x = 1\n",
    },
  ],
}

describe("language to extension mapping", () => {
  it("maps every supported language to its extension", () => {
    expect(getExtensionForLanguage("typescript")).toBe("ts")
    expect(getExtensionForLanguage("javascript")).toBe("js")
    expect(getExtensionForLanguage("python")).toBe("py")
    expect(getExtensionForLanguage("shell")).toBe("sh")
    expect(getExtensionForLanguage("sql")).toBe("sql")
    expect(getExtensionForLanguage("json")).toBe("json")
    expect(getExtensionForLanguage("yaml")).toBe("yml")
    expect(getExtensionForLanguage("markdown")).toBe("md")
    expect(getExtensionForLanguage("go")).toBe("go")
    expect(getExtensionForLanguage("rust")).toBe("rs")
    expect(getExtensionForLanguage("java")).toBe("java")
    expect(getExtensionForLanguage("text")).toBe("txt")
    expect(getExtensionForLanguage("unknown")).toBe("txt")
    expect(getExtensionForLanguage(undefined)).toBe("txt")
  })

  it("prefers explicit file_name over language extension", () => {
    expect(buildFileName("button.tsx", "python")).toBe("button.tsx")
    expect(buildFileName(undefined, "python")).toBe("snippet.py")
    expect(buildFileName("  ", "yaml")).toBe("snippet.yml")
    expect(buildFileName()).toBe("snippet.txt")
  })
})

describe("creates", () => {
  beforeEach(() => {
    nock.disableNetConnect()
  })

  afterEach(() => {
    nock.cleanAll()
    nock.enableNetConnect()
  })

  describe("create_paste", () => {
    it("creates a paste with language extension, tags, and Idempotency-Key", async () => {
      let capturedBody: Record<string, unknown> = {}
      let idempotencyKey = ""

      const scope = nock(BASE_URL)
        .post("/api/v1/pastes", (body) => {
          capturedBody = body
          return true
        })
        .matchHeader("idempotency-key", (val) => {
          idempotencyKey = val
          return val.startsWith("zapier-")
        })
        .reply(201, { paste: samplePaste })

      const result = await appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          title: "Button",
          content: "export const x = 1\n",
          language: "typescript",
          description: "Reusable button",
          visibility: "unlisted",
          collection: "ui",
          tags: "react, ui ",
          expiry: "never",
        },
      })

      expect(scope.isDone()).toBe(true)
      expect(idempotencyKey).toMatch(/^zapier-/)
      expect(capturedBody).toEqual({
        title: "Button",
        description: "Reusable button",
        visibility: "unlisted",
        collection: "ui",
        tags: ["react", "ui"],
        files: [{ name: "snippet.ts", content: "export const x = 1\n" }],
      })
      expect(result.content).toBe("export const x = 1\n")
      expect(result.language).toBe("typescript")
      expect(result.url).toBe("https://sniptide.com/k7Qe2x")
    })

    it("follows up with PATCH when expiry is set and merges expiresAt", async () => {
      const postScope = nock(BASE_URL).post("/api/v1/pastes").reply(201, { paste: samplePaste })

      const patchScope = nock(BASE_URL)
        .patch(`/api/v1/pastes/${samplePaste.id}`, { expiry: "1w" })
        .reply(200, {
          paste: { ...samplePaste, expiresAt: "2026-10-20T08:02:11.000Z" },
          settings: { expiresAt: "2026-10-20T08:02:11.000Z" },
        })

      const result = await appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          title: "Button",
          content: "export const x = 1\n",
          expiry: "1w",
        },
      })

      expect(postScope.isDone()).toBe(true)
      expect(patchScope.isDone()).toBe(true)
      expect(result.expiresAt).toBe("2026-10-20T08:02:11.000Z")
    })

    it("returns created paste with expiryWarning if expiry PATCH fails", async () => {
      nock(BASE_URL).post("/api/v1/pastes").reply(201, { paste: samplePaste })

      nock(BASE_URL)
        .patch(`/api/v1/pastes/${samplePaste.id}`, { expiry: "1d" })
        .reply(500, { ok: false, code: "internal_error", message: "Could not update expiry" })

      const result = await appTester(App.creates.create_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          title: "Button",
          content: "export const x = 1\n",
          expiry: "1d",
        },
      })

      expect(result.id).toBe(samplePaste.id)
      expect(result.url).toBe("https://sniptide.com/k7Qe2x")
      expect(result.expiryWarning).toContain("https://sniptide.com/k7Qe2x")
      expect(result.expiryWarning).toContain("Could not update expiry")
    })

    it("returns friendly error when collection does not exist (404)", async () => {
      nock(BASE_URL).post("/api/v1/pastes").reply(404, {
        ok: false,
        code: "not_found",
        message: "Collection not found.",
      })

      await expect(
        appTester(App.creates.create_paste.operation.perform, {
          authData: { access_token: "tok" },
          inputData: {
            title: "Button",
            content: "hello",
            collection: "missing",
          },
        }),
      ).rejects.toThrow("That collection doesn't exist. Pick one from the list or create it first.")
    })
  })

  describe("update_paste", () => {
    it("performs read-merge-write preserving title and extra files when only content changes", async () => {
      const existingPaste = {
        ...samplePaste,
        files: [
          { name: "button.tsx", language: "typescript", content: "old content" },
          { name: "hook.ts", language: "typescript", content: "keep me" },
        ],
      }

      let putBody: Record<string, unknown> = {}

      const getScope = nock(BASE_URL)
        .get(`/api/v1/pastes/${samplePaste.id}`)
        .reply(200, { paste: existingPaste })

      const putScope = nock(BASE_URL)
        .put(`/api/v1/pastes/${samplePaste.id}`, (body) => {
          putBody = body
          return true
        })
        .reply(200, {
          paste: {
            ...existingPaste,
            files: [
              { name: "button.tsx", language: "typescript", content: "new content" },
              { name: "hook.ts", language: "typescript", content: "keep me" },
            ],
          },
        })

      const result = await appTester(App.creates.update_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          paste_id: samplePaste.id,
          content: "new content",
        },
      })

      expect(getScope.isDone()).toBe(true)
      expect(putScope.isDone()).toBe(true)
      expect(putBody).toEqual({
        title: "Button",
        files: [
          { name: "button.tsx", content: "new content" },
          { name: "hook.ts", content: "keep me" },
        ],
      })
      expect(result.content).toBe("new content")
      expect(result.files).toHaveLength(2)
      expect(result.files[1]?.content).toBe("keep me")
    })

    it("sends collection: null when remove_from_collection is true and patches visibility/expiry", async () => {
      let putBody: Record<string, unknown> = {}

      nock(BASE_URL).get(`/api/v1/pastes/${samplePaste.id}`).reply(200, { paste: samplePaste })

      const putScope = nock(BASE_URL)
        .put(`/api/v1/pastes/${samplePaste.id}`, (body) => {
          putBody = body
          return true
        })
        .reply(200, { paste: { ...samplePaste, collection: null } })

      const patchScope = nock(BASE_URL)
        .patch(`/api/v1/pastes/${samplePaste.id}`, {
          visibility: "public",
          expiry: "1m",
        })
        .reply(200, {
          paste: {
            ...samplePaste,
            collection: null,
            visibility: "public",
            expiresAt: "2026-11-13T08:02:11.000Z",
          },
          settings: { expiresAt: "2026-11-13T08:02:11.000Z" },
        })

      const result = await appTester(App.creates.update_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          paste_id: samplePaste.id,
          remove_from_collection: true,
          visibility: "public",
          expiry: "1m",
        },
      })

      expect(putScope.isDone()).toBe(true)
      expect(patchScope.isDone()).toBe(true)
      expect(putBody.collection).toBeNull()
      expect(result.visibility).toBe("public")
      expect(result.expiresAt).toBe("2026-11-13T08:02:11.000Z")
    })

    it("skips PUT when only visibility is updated", async () => {
      nock(BASE_URL).get(`/api/v1/pastes/${samplePaste.id}`).reply(200, { paste: samplePaste })

      const patchScope = nock(BASE_URL)
        .patch(`/api/v1/pastes/${samplePaste.id}`, { visibility: "private" })
        .reply(200, {
          paste: { ...samplePaste, visibility: "private" },
          settings: { expiresAt: null },
        })

      const result = await appTester(App.creates.update_paste.operation.perform, {
        authData: { access_token: "tok" },
        inputData: {
          paste_id: samplePaste.id,
          visibility: "private",
        },
      })

      expect(patchScope.isDone()).toBe(true)
      expect(result.visibility).toBe("private")
    })
  })

  describe("create_collection", () => {
    it("creates a collection with Idempotency-Key and returns id = slug", async () => {
      const scope = nock(BASE_URL)
        .post("/api/v1/collections", { name: "Auth recipes" })
        .matchHeader("idempotency-key", /^zapier-/)
        .reply(201, {
          collection: { slug: "auth-recipes", name: "Auth recipes", pasteCount: 0 },
        })

      const result = await appTester(App.creates.create_collection.operation.perform, {
        authData: { access_token: "tok" },
        inputData: { name: "Auth recipes" },
      })

      expect(scope.isDone()).toBe(true)
      expect(result).toEqual({
        id: "auth-recipes",
        slug: "auth-recipes",
        name: "Auth recipes",
        pasteCount: 0,
      })
    })

    it("returns friendly message on 409 duplicate", async () => {
      nock(BASE_URL)
        .post("/api/v1/collections", { name: "Auth recipes" })
        .reply(409, { ok: false, code: "conflict", message: "Duplicate" })

      await expect(
        appTester(App.creates.create_collection.operation.perform, {
          authData: { access_token: "tok" },
          inputData: { name: "Auth recipes" },
        }),
      ).rejects.toThrow(/You already have a collection called .*Auth recipes/)
    })

    it("returns friendly message on 422 limit reached", async () => {
      nock(BASE_URL)
        .post("/api/v1/collections", { name: "Extra" })
        .reply(422, { ok: false, code: "unprocessable_entity", message: "Limit" })

      await expect(
        appTester(App.creates.create_collection.operation.perform, {
          authData: { access_token: "tok" },
          inputData: { name: "Extra" },
        }),
      ).rejects.toThrow("You can have up to 50 collections.")
    })
  })
})

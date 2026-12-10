import { randomUUID } from "node:crypto"
import { type Bundle, defineCreate, type ZObject } from "zapier-platform-core"

import {
  BASE_URL,
  buildFileName,
  EXPIRY_CHOICES,
  type FlattenedPaste,
  flattenPaste,
  LANGUAGE_CHOICES,
  PASTE_FULL_OUTPUT_FIELDS,
  PASTE_FULL_SAMPLE,
  type PasteResponse,
  parseTags,
  VISIBILITY_CHOICES,
} from "../constants.js"

interface CreatePasteResponse {
  paste: PasteResponse
}

interface PatchPasteResponse {
  paste?: PasteResponse
  settings?: {
    expiresAt?: string | null
  }
}

const perform = async (z: ZObject, bundle: Bundle): Promise<FlattenedPaste> => {
  const title = String(bundle.inputData.title ?? "").trim()
  const content = String(bundle.inputData.content ?? "")
  const language =
    typeof bundle.inputData.language === "string" ? bundle.inputData.language : undefined
  const fileName =
    typeof bundle.inputData.file_name === "string" ? bundle.inputData.file_name : undefined
  const description =
    typeof bundle.inputData.description === "string" ? bundle.inputData.description.trim() : ""
  const visibility =
    typeof bundle.inputData.visibility === "string" && bundle.inputData.visibility.trim()
      ? bundle.inputData.visibility.trim()
      : "private"
  const collection =
    typeof bundle.inputData.collection === "string" ? bundle.inputData.collection.trim() : ""
  const tags = parseTags(
    typeof bundle.inputData.tags === "string" ? bundle.inputData.tags : undefined,
  )
  const expiry = typeof bundle.inputData.expiry === "string" ? bundle.inputData.expiry.trim() : ""

  const body: Record<string, unknown> = {
    title,
    visibility,
    files: [
      {
        name: buildFileName(fileName, language),
        content,
      },
    ],
  }

  if (description) {
    body.description = description
  }
  if (collection) {
    body.collection = collection
  }
  if (tags.length > 0) {
    body.tags = tags
  }

  const createResponse = await z.request({
    url: `${BASE_URL}/api/v1/pastes`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `zapier-${randomUUID()}`,
    },
    body,
    skipThrowForStatus: Boolean(collection),
  })

  if (collection && createResponse.status === 404) {
    throw new z.errors.Error(
      "That collection doesn't exist. Pick one from the list or create it first.",
      "NotFound",
      404,
    )
  }

  const created = (createResponse.data as CreatePasteResponse).paste
  const output = flattenPaste(created)

  if (expiry && expiry !== "never") {
    try {
      const patchResponse = await z.request({
        url: `${BASE_URL}/api/v1/pastes/${encodeURIComponent(created.id)}`,
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: { expiry },
      })
      const patchData = patchResponse.data as PatchPasteResponse
      const expiresAt = patchData.settings?.expiresAt ?? patchData.paste?.expiresAt ?? null
      return {
        ...output,
        expiresAt,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to set expiry."
      return {
        ...output,
        expiryWarning: `Paste was created (${output.url}), but setting expiry failed: ${message}`,
      }
    }
  }

  return output
}

export default defineCreate({
  key: "create_paste",
  noun: "Paste",

  display: {
    label: "Create Paste",
    description: "Creates a new paste in your Sniptide account and returns its share link.",
  },

  operation: {
    inputFields: [
      {
        key: "title",
        label: "Title",
        type: "string",
        required: true,
        helpText: "Paste title (1 to 120 characters).",
      },
      {
        key: "content",
        label: "Content",
        type: "text",
        required: true,
        helpText:
          "End-to-end encrypted pastes can only be created in the Sniptide web app. Pastes created by Zapier are not end-to-end encrypted.",
      },
      {
        key: "language",
        label: "Language",
        type: "string",
        required: false,
        choices: LANGUAGE_CHOICES,
        helpText:
          "Syntax highlighting language. Sets the default file extension when File Name is blank.",
      },
      {
        key: "file_name",
        label: "File Name",
        type: "string",
        required: false,
        helpText:
          "File name including extension (for example, button.tsx). Overrides the default extension from Language.",
      },
      {
        key: "description",
        label: "Description",
        type: "string",
        required: false,
        helpText: "Short description (up to 280 characters).",
      },
      {
        key: "visibility",
        label: "Visibility",
        type: "string",
        required: false,
        default: "private",
        choices: VISIBILITY_CHOICES,
        helpText: "Who can view the paste.",
      },
      {
        key: "collection",
        label: "Collection",
        type: "string",
        required: false,
        dynamic: "list_collections.id.name",
        helpText: "Existing collection to add this paste to.",
      },
      {
        key: "tags",
        label: "Tags",
        type: "string",
        required: false,
        helpText: "Comma-separated tags (up to 20 tags, no spaces inside a tag).",
      },
      {
        key: "expiry",
        label: "Expires After",
        type: "string",
        required: false,
        default: "never",
        choices: EXPIRY_CHOICES,
        helpText: "How long until the paste expires.",
      },
    ],
    perform,
    sample: PASTE_FULL_SAMPLE,
    outputFields: PASTE_FULL_OUTPUT_FIELDS,
  },
})

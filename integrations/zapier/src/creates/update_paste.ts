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

interface PasteEnvelope {
  paste: PasteResponse
}

interface PatchPasteResponse {
  paste?: PasteResponse
  settings?: {
    expiresAt?: string | null
  }
}

const getTrimmedString = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const perform = async (z: ZObject, bundle: Bundle): Promise<FlattenedPaste> => {
  const pasteId = String(bundle.inputData.paste_id ?? "").trim()
  const encodedId = encodeURIComponent(pasteId)

  const getResponse = await z.request({
    url: `${BASE_URL}/api/v1/pastes/${encodedId}`,
    method: "GET",
  })

  let current = (getResponse.data as PasteEnvelope).paste

  const title = getTrimmedString(bundle.inputData.title)
  const content =
    typeof bundle.inputData.content === "string" && bundle.inputData.content.length > 0
      ? bundle.inputData.content
      : undefined
  const fileName = getTrimmedString(bundle.inputData.file_name)
  const language = getTrimmedString(bundle.inputData.language)
  const description = getTrimmedString(bundle.inputData.description)
  const removeFromCollection = Boolean(bundle.inputData.remove_from_collection)
  const collection = getTrimmedString(bundle.inputData.collection)
  const tagsRaw = getTrimmedString(bundle.inputData.tags)

  const needsPut =
    Boolean(title) ||
    content !== undefined ||
    Boolean(fileName) ||
    Boolean(language) ||
    Boolean(description) ||
    removeFromCollection ||
    Boolean(collection) ||
    Boolean(tagsRaw)

  if (needsPut) {
    const existingFiles = current.files.map((file) => ({
      name: file.name,
      content: file.content,
    }))

    if (existingFiles.length === 0) {
      existingFiles.push({
        name: buildFileName(fileName, language),
        content: content ?? "",
      })
    } else if (content !== undefined || fileName || language) {
      const first = existingFiles[0]
      if (first) {
        const nextName = fileName || language ? buildFileName(fileName, language) : first.name
        existingFiles[0] = {
          name: nextName,
          content: content ?? first.content,
        }
      }
    }

    const putBody: Record<string, unknown> = {
      title: title ?? current.title,
      files: existingFiles,
    }

    if (description) {
      putBody.description = description
    }
    if (removeFromCollection) {
      putBody.collection = null
    } else if (collection) {
      putBody.collection = collection
    }
    if (tagsRaw) {
      putBody.tags = parseTags(tagsRaw)
    }

    const putResponse = await z.request({
      url: `${BASE_URL}/api/v1/pastes/${encodedId}`,
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
      },
      body: putBody,
    })

    current = (putResponse.data as PasteEnvelope).paste
  }

  const visibility = getTrimmedString(bundle.inputData.visibility)
  const expiry = getTrimmedString(bundle.inputData.expiry)

  if (visibility || expiry) {
    const patchBody: Record<string, string> = {}
    if (visibility) {
      patchBody.visibility = visibility
    }
    if (expiry) {
      patchBody.expiry = expiry
    }

    const patchResponse = await z.request({
      url: `${BASE_URL}/api/v1/pastes/${encodedId}`,
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: patchBody,
    })

    const patchData = patchResponse.data as PatchPasteResponse
    if (patchData.paste) {
      current = {
        ...current,
        ...patchData.paste,
        files: patchData.paste.files ?? current.files,
      }
    }
    if (patchData.settings && "expiresAt" in patchData.settings) {
      current = {
        ...current,
        expiresAt: patchData.settings.expiresAt ?? null,
      }
    }
  }

  return flattenPaste(current)
}

export default defineCreate({
  key: "update_paste",
  noun: "Paste",

  display: {
    label: "Update Paste",
    description: "Updates an existing paste's title, content, collection or sharing settings.",
  },

  operation: {
    inputFields: [
      {
        key: "paste_id",
        label: "Paste",
        type: "string",
        required: true,
        dynamic: "new_paste.id.title",
        search: "find_paste.id",
        helpText: "The ID or slug of the paste to update.",
      },
      {
        key: "title",
        label: "Title",
        type: "string",
        required: false,
        helpText: "Leave blank to keep the existing title.",
      },
      {
        key: "content",
        label: "Content",
        type: "text",
        required: false,
        helpText:
          "Replaces the first file's content. For multi-file pastes, only the first file's content can be edited in this version.",
      },
      {
        key: "language",
        label: "Language",
        type: "string",
        required: false,
        choices: LANGUAGE_CHOICES,
        helpText: "Updates the first file's extension when File Name is blank.",
      },
      {
        key: "file_name",
        label: "File Name",
        type: "string",
        required: false,
        helpText: "Replaces the first file's name.",
      },
      {
        key: "description",
        label: "Description",
        type: "string",
        required: false,
        helpText: "Short description (up to 280 characters).",
      },
      {
        key: "collection",
        label: "Collection",
        type: "string",
        required: false,
        dynamic: "list_collections.id.name",
        helpText: "Move the paste into this collection.",
      },
      {
        key: "remove_from_collection",
        label: "Remove From Collection",
        type: "boolean",
        required: false,
        helpText: "Set to true to remove this paste from its current collection.",
      },
      {
        key: "tags",
        label: "Tags",
        type: "string",
        required: false,
        helpText: "Comma-separated tags (replaces existing tags when set).",
      },
      {
        key: "visibility",
        label: "Visibility",
        type: "string",
        required: false,
        choices: VISIBILITY_CHOICES,
      },
      {
        key: "expiry",
        label: "Expires After",
        type: "string",
        required: false,
        choices: EXPIRY_CHOICES,
      },
    ],
    perform,
    sample: PASTE_FULL_SAMPLE,
    outputFields: PASTE_FULL_OUTPUT_FIELDS,
  },
})

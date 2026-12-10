import { type Bundle, defineSearch, type ZObject } from "zapier-platform-core"

import {
  BASE_URL,
  PASTE_SUMMARY_OUTPUT_FIELDS,
  PASTE_SUMMARY_SAMPLE,
  type PasteResponse,
  type PasteSummary,
} from "../constants.js"

interface PastesSearchResponse {
  pastes: PasteSummary[]
}

interface PasteDetailResponse {
  paste: PasteResponse
}

interface FoundPaste extends PasteSummary {
  content?: string
}

const perform = async (z: ZObject, bundle: Bundle): Promise<FoundPaste[]> => {
  const query = String(bundle.inputData.query ?? "").trim()
  const collection =
    typeof bundle.inputData.collection === "string" ? bundle.inputData.collection.trim() : ""

  const params: Record<string, string | number> = {
    q: query,
    limit: 20,
  }
  if (collection) {
    params.collection = collection
  }

  const response = await z.request({
    url: `${BASE_URL}/api/v1/pastes`,
    method: "GET",
    params,
  })

  const data = response.data as PastesSearchResponse
  const pastes: FoundPaste[] = data.pastes ?? []
  const first = pastes[0]
  if (!first) {
    return []
  }

  try {
    const detailResponse = await z.request({
      url: `${BASE_URL}/api/v1/pastes/${encodeURIComponent(first.id)}`,
      method: "GET",
      skipThrowForStatus: true,
    })
    if (detailResponse.status >= 200 && detailResponse.status < 300) {
      const detail = (detailResponse.data as PasteDetailResponse).paste
      const firstFile = detail?.files?.[0]
      if (firstFile) {
        pastes[0] = {
          ...first,
          content: firstFile.content,
        }
      }
    }
  } catch {
    // Keep the search summary if fetching file content fails.
  }

  return pastes
}

export default defineSearch({
  key: "find_paste",
  noun: "Paste",

  display: {
    label: "Find Paste",
    description: "Finds a paste in your Sniptide account by title, tags, file path or code.",
  },

  operation: {
    inputFields: [
      {
        key: "query",
        label: "Query",
        type: "string",
        required: true,
        helpText: "Search text matching title, slug, description, tags, file paths or code.",
      },
      {
        key: "collection",
        label: "Collection",
        type: "string",
        required: false,
        dynamic: "list_collections.id.name",
        helpText: "Limit search to pastes in this collection.",
      },
    ],
    perform,
    sample: {
      ...PASTE_SUMMARY_SAMPLE,
      content: "export const Button = () => <button>Go</button>\n",
    },
    outputFields: [
      ...PASTE_SUMMARY_OUTPUT_FIELDS,
      { key: "content", label: "Content", type: "string" },
    ],
  },
})

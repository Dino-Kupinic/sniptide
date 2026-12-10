import { type Bundle, defineTrigger, type ZObject } from "zapier-platform-core"

import {
  BASE_URL,
  PASTE_SUMMARY_OUTPUT_FIELDS,
  PASTE_SUMMARY_SAMPLE,
  type PasteSummary,
} from "../constants.js"

interface PastesListResponse {
  pastes: PasteSummary[]
  nextCursor?: string | null
}

const perform = async (z: ZObject, bundle: Bundle): Promise<PasteSummary[]> => {
  const params: Record<string, string | number> = {
    limit: 100,
  }

  const collection =
    typeof bundle.inputData.collection === "string" ? bundle.inputData.collection.trim() : ""
  if (collection) {
    params.collection = collection
  }

  const response = await z.request({
    url: `${BASE_URL}/api/v1/pastes`,
    method: "GET",
    params,
    skipThrowForStatus: true,
  })

  if (response.status === 404) {
    return []
  }

  const data = response.data as PastesListResponse
  return data.pastes ?? []
}

export default defineTrigger({
  key: "new_paste",
  noun: "Paste",

  display: {
    label: "New Paste",
    description: "Triggers when you create a new paste in Sniptide.",
  },

  operation: {
    inputFields: [
      {
        key: "collection",
        label: "Collection",
        type: "string",
        required: false,
        dynamic: "list_collections.id.name",
        helpText: "Only trigger for pastes in this collection.",
      },
    ],
    perform,
    sample: PASTE_SUMMARY_SAMPLE,
    outputFields: PASTE_SUMMARY_OUTPUT_FIELDS,
  },
})

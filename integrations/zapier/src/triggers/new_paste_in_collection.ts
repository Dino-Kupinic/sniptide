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
  const collection =
    typeof bundle.inputData.collection === "string" ? bundle.inputData.collection.trim() : ""

  const response = await z.request({
    url: `${BASE_URL}/api/v1/pastes`,
    method: "GET",
    params: {
      collection,
      limit: 100,
    },
    skipThrowForStatus: true,
  })

  if (response.status === 404) {
    return []
  }

  const data = response.data as PastesListResponse
  return data.pastes ?? []
}

export default defineTrigger({
  key: "new_paste_in_collection",
  noun: "Paste",

  display: {
    label: "New Paste in Collection",
    description: "Triggers when a new paste is added to a collection you choose.",
  },

  operation: {
    inputFields: [
      {
        key: "collection",
        label: "Collection",
        type: "string",
        required: true,
        dynamic: "list_collections.id.name",
        helpText: "Choose the collection to watch for new pastes.",
      },
    ],
    perform,
    sample: PASTE_SUMMARY_SAMPLE,
    outputFields: PASTE_SUMMARY_OUTPUT_FIELDS,
  },
})

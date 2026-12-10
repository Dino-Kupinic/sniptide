import { type Bundle, defineTrigger, type ZObject } from "zapier-platform-core"

import {
  BASE_URL,
  COLLECTION_OUTPUT_FIELDS,
  COLLECTION_SAMPLE,
  type CollectionItem,
  type CollectionOutput,
  toCollectionOutput,
} from "../constants.js"

interface CollectionsResponse {
  collections: CollectionItem[]
}

const perform = async (z: ZObject, _bundle: Bundle): Promise<CollectionOutput[]> => {
  const response = await z.request({
    url: `${BASE_URL}/api/v1/collections`,
    method: "GET",
    skipThrowForStatus: true,
  })

  if (response.status === 404) {
    return []
  }

  const data = response.data as CollectionsResponse
  // GET /api/v1/collections returns oldest first (max 50); reverse so newest appears first for polling.
  return [...(data.collections ?? [])].reverse().map(toCollectionOutput)
}

export default defineTrigger({
  key: "new_collection",
  noun: "Collection",

  display: {
    label: "New Collection",
    description: "Triggers when you create a new collection in Sniptide.",
    hidden: true,
  },

  operation: {
    perform,
    sample: COLLECTION_SAMPLE,
    outputFields: COLLECTION_OUTPUT_FIELDS,
  },
})

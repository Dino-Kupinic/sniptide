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
  })

  if (response.status === 404) {
    return []
  }

  const data = response.data as CollectionsResponse
  return (data.collections ?? []).map(toCollectionOutput)
}

export default defineTrigger({
  key: "list_collections",
  noun: "Collection",

  display: {
    label: "List Collections",
    description: "Lists your Sniptide collections for dropdown fields.",
    hidden: true,
  },

  operation: {
    perform,
    sample: COLLECTION_SAMPLE,
    outputFields: COLLECTION_OUTPUT_FIELDS,
  },
})

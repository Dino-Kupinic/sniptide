import { type Bundle, defineSearch, type ZObject } from "zapier-platform-core"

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

const perform = async (z: ZObject, bundle: Bundle): Promise<CollectionOutput[]> => {
  const query = String(bundle.inputData.name ?? "")
    .trim()
    .toLowerCase()

  if (!query) {
    return []
  }

  const response = await z.request({
    url: `${BASE_URL}/api/v1/collections`,
    method: "GET",
  })

  const collections = (response.data as CollectionsResponse).collections ?? []

  const exactSlug = collections.filter((item) => item.slug.toLowerCase() === query)
  if (exactSlug.length > 0) {
    return exactSlug.map(toCollectionOutput)
  }

  const exactName = collections.filter((item) => item.name.toLowerCase() === query)
  if (exactName.length > 0) {
    return exactName.map(toCollectionOutput)
  }

  const partial = collections.filter(
    (item) => item.name.toLowerCase().includes(query) || item.slug.toLowerCase().includes(query),
  )
  return partial.map(toCollectionOutput)
}

export default defineSearch({
  key: "find_collection",
  noun: "Collection",

  display: {
    label: "Find Collection",
    description: "Finds a collection in your Sniptide account by name or slug.",
  },

  operation: {
    inputFields: [
      {
        key: "name",
        label: "Name",
        type: "string",
        required: true,
        helpText: "Collection name or slug to search for.",
      },
    ],
    perform,
    sample: COLLECTION_SAMPLE,
    outputFields: COLLECTION_OUTPUT_FIELDS,
  },
})

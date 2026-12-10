import { randomUUID } from "node:crypto"
import { type Bundle, defineCreate, type ZObject } from "zapier-platform-core"

import {
  BASE_URL,
  COLLECTION_OUTPUT_FIELDS,
  COLLECTION_SAMPLE,
  type CollectionItem,
  type CollectionOutput,
  toCollectionOutput,
} from "../constants.js"

interface CreateCollectionResponse {
  collection: CollectionItem
}

const perform = async (z: ZObject, bundle: Bundle): Promise<CollectionOutput> => {
  const name = String(bundle.inputData.name ?? "").trim()

  const response = await z.request({
    url: `${BASE_URL}/api/v1/collections`,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `zapier-${randomUUID()}`,
    },
    body: { name },
    skipThrowForStatus: true,
  })

  if (response.status === 409) {
    throw new z.errors.Error(`You already have a collection called "${name}".`, "Conflict", 409)
  }
  if (response.status === 422) {
    throw new z.errors.Error("You can have up to 50 collections.", "UnprocessableEntity", 422)
  }

  const data = response.data as CreateCollectionResponse
  return toCollectionOutput(data.collection)
}

export default defineCreate({
  key: "create_collection",
  noun: "Collection",

  display: {
    label: "Create Collection",
    description: "Creates a new collection in your Sniptide account.",
  },

  operation: {
    inputFields: [
      {
        key: "name",
        label: "Name",
        type: "string",
        required: true,
        helpText: "Collection name (1 to 40 characters).",
      },
    ],
    perform,
    sample: COLLECTION_SAMPLE,
    outputFields: COLLECTION_OUTPUT_FIELDS,
  },
})

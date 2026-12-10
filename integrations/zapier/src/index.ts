import zapier, { defineApp } from "zapier-platform-core"

import packageJson from "../package.json" with { type: "json" }

import authentication from "./authentication.js"
import createCollection from "./creates/create_collection.js"
import createPaste from "./creates/create_paste.js"
import updatePaste from "./creates/update_paste.js"
import { afters, befores } from "./middleware.js"
import findCollection from "./searches/find_collection.js"
import findPaste from "./searches/find_paste.js"
import listCollections from "./triggers/list_collections.js"
import newCollection from "./triggers/new_collection.js"
import newPaste from "./triggers/new_paste.js"
import newPasteInCollection from "./triggers/new_paste_in_collection.js"

export default defineApp({
  version: packageJson.version,
  platformVersion: zapier.version,

  flags: {
    cleanInputData: false,
  },

  authentication,
  beforeRequest: [...befores],
  afterResponse: [...afters],

  triggers: {
    [newPaste.key]: newPaste,
    [newPasteInCollection.key]: newPasteInCollection,
    [newCollection.key]: newCollection,
    [listCollections.key]: listCollections,
  },

  creates: {
    [createPaste.key]: createPaste,
    [updatePaste.key]: updatePaste,
    [createCollection.key]: createCollection,
  },

  searches: {
    [findPaste.key]: findPaste,
    [findCollection.key]: findCollection,
  },
})

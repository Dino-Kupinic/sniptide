import { createDb, type Database } from "@workspace/db"

import { getConfig } from "./config"

const globalDb = globalThis as typeof globalThis & { __sniptideAdminDb?: Database }

export function getDb() {
  globalDb.__sniptideAdminDb ??= createDb(getConfig().databaseUrl)
  return globalDb.__sniptideAdminDb
}

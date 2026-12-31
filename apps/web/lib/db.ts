import "server-only"

import { createDb, type Database } from "@workspace/db"

import { getConfig } from "@/lib/config"

import { instrumentDatabase } from "./telemetry"

const globalDb = globalThis as typeof globalThis & { __sniptideDb?: Database }

export function getDb(): Database {
  if (!globalDb.__sniptideDb) {
    const url = getConfig().databaseUrl
    if (!url) throw new Error("DATABASE_URL is not set (see apps/web/.env.example).")
    globalDb.__sniptideDb = instrumentDatabase(createDb(url))
  }
  return globalDb.__sniptideDb
}

import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"

import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { PostgresError } from "postgres"

import type { Database } from "./index"

export const MIGRATION_LOCK = 0x5e1d_7a1e

export interface MigrationReport {
  applied: string[]

  ahead: string[]
}

async function recordedMigrations(tx: Pick<Database, "transaction">) {
  try {
    return await tx.transaction(async (inner) => {
      const rows = await inner.execute<{ name: string | null }>(
        sql`select name from drizzle.__drizzle_migrations`,
      )
      return new Set(rows.flatMap((row) => (row.name ? [row.name] : [])))
    })
  } catch {
    return new Set<string>()
  }
}

function listMigrationNames(migrationsFolder: string): string[] {
  return readdirSync(migrationsFolder, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() && existsSync(path.join(migrationsFolder, entry.name, "migration.sql")),
    )
    .map((entry) => entry.name)
    .sort()
}

export async function migrateDb(db: Database, migrationsFolder: string): Promise<MigrationReport> {
  const attempt = () =>
    db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '5min'`)
      await tx.execute(sql`SET LOCAL lock_timeout = '60s'`)
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK})`)
      await tx.execute(sql`SET LOCAL lock_timeout = '5s'`)
      const known = listMigrationNames(migrationsFolder)
      const before = await recordedMigrations(tx)
      const applied = known.filter((name) => !before.has(name))
      if (applied.length > 0) {
        await migrate(tx, { migrationsFolder })
      }
      const local = new Set(known)
      return {
        applied,
        ahead: [...before].filter((name) => !local.has(name)),
      }
    })

  try {
    return await attempt()
  } catch (error) {
    const cause =
      error instanceof Error && error.cause instanceof PostgresError ? error.cause : error
    if (!(cause instanceof PostgresError) || cause.code !== "55P03") throw error
    console.warn(JSON.stringify({ event: "migration_lock_retry", retryDelayMs: 1000 }))
    await delay(1000)
    return attempt()
  }
}

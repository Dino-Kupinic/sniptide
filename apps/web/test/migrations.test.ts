import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { createDb } from "@workspace/db"
import { migrateDb, MIGRATION_LOCK } from "@workspace/db/migrate"

import { hasDatabase, testDatabaseUrl } from "./harness"

const describeDb = hasDatabase ? describe : describe.skip
const folder = path.join(import.meta.dir, "../../../packages/db/migrations")

describeDb("migration coordination", () => {
  test("a startup waits for another migrator and releases its lock afterward", async () => {
    if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required")
    const db = createDb(testDatabaseUrl)
    const connection = await db.$client.reserve()
    await connection`select pg_advisory_lock(${MIGRATION_LOCK})`
    let settled = false
    const migration = migrateDb(db, folder).then(() => {
      settled = true
    })
    try {
      let waiting = false
      for (let i = 0; i < 100 && !waiting; i++) {
        const [row] =
          await connection`select exists(select 1 from pg_locks where locktype = 'advisory' and objid = ${MIGRATION_LOCK} and not granted) as waiting`
        waiting = row?.waiting === true
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10))
      }
      expect(waiting).toBe(true)
      expect(settled).toBe(false)
    } finally {
      await connection`select pg_advisory_unlock(${MIGRATION_LOCK})`
      await migration
      const [row] = await connection`select pg_try_advisory_lock(${MIGRATION_LOCK}) as locked`
      expect(row?.locked).toBe(true)
      await connection`select pg_advisory_unlock(${MIGRATION_LOCK})`
      connection.release()
      await db.$client.end()
    }
  })

  test("failed migrations release the lock and transaction connection", async () => {
    if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required")
    const db = createDb(testDatabaseUrl)
    try {
      await expect(migrateDb(db, path.join(folder, "does-not-exist"))).rejects.toThrow()
      const connection = await db.$client.reserve()
      try {
        const [row] = await connection`select pg_try_advisory_lock(${MIGRATION_LOCK}) as locked`
        expect(row?.locked).toBe(true)
        await connection`select pg_advisory_unlock(${MIGRATION_LOCK})`
      } finally {
        connection.release()
      }
    } finally {
      await db.$client.end()
    }
  })

  test("a blocked DDL statement releases the migration lock and retries the upgrade", async () => {
    const name = "99991231235959_lock_retry"
    const pending = folderWith({
      [name]: "ALTER TABLE migration_lock_test ADD COLUMN retried boolean;",
    })
    try {
      await onFreshDatabase(async (db) => {
        await migrateDb(db, folder)
        await db.$client`CREATE TABLE migration_lock_test (id integer)`
        const ready = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const blocker = db.$client.begin(async (tx) => {
          await tx`LOCK TABLE migration_lock_test IN ACCESS SHARE MODE`
          ready.resolve()
          await release.promise
        })
        await Promise.race([ready.promise, blocker])
        const migration = migrateDb(db, pending)
        void migration.catch(() => {})
        try {
          let waited = false
          let released = false
          const deadline = Date.now() + 6500
          while (!released && Date.now() < deadline) {
            const [row] = await db.$client`
              SELECT exists(
                SELECT 1 FROM pg_locks
                WHERE relation = 'migration_lock_test'::regclass
                  AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
                  AND mode = 'AccessExclusiveLock' AND NOT granted
              ) AS waiting`
            released = waited && !row?.waiting
            waited ||= row?.waiting === true
            if (!released) await Bun.sleep(25)
          }
          expect(released).toBe(true)
        } finally {
          release.resolve()
          await blocker
          expect((await migration).applied).toEqual([name])
        }
      })
    } finally {
      fs.rmSync(pending, { recursive: true, force: true })
    }
  }, 15_000)
})

// Statements Postgres can't roll back, or won't run inside a transaction. Every pending migration
// runs in one transaction (migrateDb), so one of these would either fail every upgrade or, worse,
// leave part of a failed upgrade behind. Keep migrations to ordinary, transactional DDL and DML.
const NON_TRANSACTIONAL = [
  /\bconcurrently\b/i,
  /\balter\s+type\b[^;]*\badd\s+value\b/i,
  /^\s*(vacuum|cluster|reindex\s+(database|system)|create\s+database|drop\s+database|alter\s+system)\b/im,
  /\bcreate\s+tablespace\b/i,
]

const ROLLING_INCOMPATIBLE = [
  /\b(drop|rename|truncate)\b/i,
  /\balter\s+(?:column\s+)?[a-z_][\w$]*\s+(?:set\s+data\s+)?type\b/i,
  /\bset\s+(?:not\s+null|logged|unlogged|tablespace|access\s+method|expression\s+as)\b/i,
  /\badd\b[^;]*\bgenerated\s+always\s+as\s*\([^;]*\bstored\b/i,
]

// These released migrations predate the rolling-upgrade check. Their SQL is immutable.
const LEGACY_ROLLING_INCOMPATIBLE = new Set([
  "20261010172500_collection_icons",
  "20261019205307_paste_version",
])

function rollingIncompatibleSql(sql: string) {
  if (/^\s*-- destructive: approved(?:\r?\n|$)/.test(sql)) return undefined
  const statements = sql.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|\bE'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:[^"]|"")*"/gi,
    (token) => (token.startsWith('"') ? " identifier " : " "),
  )
  return ROLLING_INCOMPATIBLE.find((pattern) => pattern.test(statements))
}

describe("migration files", () => {
  const migrations = fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      name: entry.name,
      sql: fs.readFileSync(path.join(folder, entry.name, "migration.sql"), "utf8"),
    }))

  test("there are migrations to check", () => {
    expect(migrations.length).toBeGreaterThan(0)
  })

  for (const migration of migrations) {
    test(`${migration.name} only uses statements a transaction can roll back`, () => {
      const forbidden = NON_TRANSACTIONAL.find((pattern) => pattern.test(migration.sql))
      expect(forbidden, `${migration.name} uses a non-transactional statement`).toBeUndefined()
    })
    if (!LEGACY_ROLLING_INCOMPATIBLE.has(migration.name)) {
      test(`${migration.name} is safe for a rolling upgrade or explicitly approved`, () => {
        expect(
          rollingIncompatibleSql(migration.sql),
          `${migration.name} needs an expand/contract release. Add -- destructive: approved after review.`,
        ).toBeUndefined()
      })
    }
  }

  test("requires approval for statements that remove or rewrite live schema", () => {
    for (const sql of [
      'ALTER TABLE paste DROP COLUMN "old";',
      'ALTER TABLE paste RENAME "old" TO "new";',
      'ALTER TABLE paste ALTER COLUMN "count" TYPE bigint;',
      "ALTER TABLE paste ALTER count SET DATA TYPE bigint;",
      "ALTER TABLE paste ALTER count SET NOT NULL;",
      "ALTER TABLE paste SET LOGGED;",
      "ALTER TABLE paste ADD COLUMN computed int GENERATED ALWAYS AS (count + 1) STORED;",
      "TRUNCATE TABLE paste;",
    ]) {
      expect(rollingIncompatibleSql(sql)).toBeDefined()
      expect(rollingIncompatibleSql(`-- destructive: approved\n${sql}`)).toBeUndefined()
    }
    expect(
      rollingIncompatibleSql(`-- We can DROP the old column later.\nALTER TABLE paste
        ADD COLUMN "rename" text DEFAULT 'drop' /* SET NOT NULL */;`),
    ).toBeUndefined()
  })
})

// A copy of the real migrations plus extra ones, in a throwaway folder.
function folderWith(extra: Record<string, string>) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-migrations-"))
  fs.cpSync(folder, copy, { recursive: true })
  for (const [name, body] of Object.entries(extra)) {
    fs.mkdirSync(path.join(copy, name))
    fs.writeFileSync(path.join(copy, name, "migration.sql"), body)
  }
  return copy
}

async function onFreshDatabase(run: (db: ReturnType<typeof createDb>) => Promise<void>) {
  if (!testDatabaseUrl) throw new Error("TEST_DATABASE_URL is required")
  const name = `migrate_check_${process.pid}_${Date.now()}`
  const admin = createDb(testDatabaseUrl)
  await admin.$client.unsafe(`CREATE DATABASE ${name}`)
  const url = new URL(testDatabaseUrl)
  url.pathname = `/${name}`
  const db = createDb(url.toString())
  try {
    await run(db)
  } finally {
    await db.$client.end()
    await admin.$client.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
    await admin.$client.end()
  }
}

describeDb("upgrading a database", () => {
  for (const duplicates of [false, true]) {
    test(`ownership integrity ${duplicates ? "refuses duplicate identities without changing data" : "unfiles dangling collections and preserves valid memberships"}`, async () => {
      const previous = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-before-integrity-"))
      try {
        for (const entry of fs.readdirSync(folder)) {
          if (!entry.endsWith("_ownership_integrity"))
            fs.cpSync(path.join(folder, entry), path.join(previous, entry), { recursive: true })
        }
        await onFreshDatabase(async (db) => {
          await migrateDb(db, previous)
          await db.$client`INSERT INTO "user" (id, name, email) VALUES ('owner', 'Owner', 'owner@example.com'), ('other', 'Other', 'other@example.com')`
          await db.$client`INSERT INTO collection (owner_id, slug, name) VALUES ('owner', 'valid', 'Valid'), ('other', 'theirs', 'Theirs')`
          await db.$client`INSERT INTO paste (owner_id, slug, title, visibility, collection, version) VALUES ('owner', 'valid', 'Valid', 'private', 'valid', 10), ('owner', 'missing', 'Missing', 'private', 'gone', 20), ('owner', 'wrong-owner', 'Wrong owner', 'private', 'theirs', 30)`
          await db.$client`INSERT INTO paste_file (paste_id, position, name, language, content) SELECT id, 0, 'a.txt', 'text', 'preserved' FROM paste`
          await db.$client`INSERT INTO signup_source (user_id, source) VALUES ('owner', 'preserved')`
          if (duplicates) {
            await db.$client`INSERT INTO account (id, provider_id, account_id, user_id) VALUES ('a', 'github', 'same', 'owner'), ('b', 'github', 'same', 'other')`
            await expect(migrateDb(db, folder)).rejects.toThrow(
              "Duplicate provider account identities",
            )
            expect([
              ...(await db.$client`SELECT collection, version::int AS version FROM paste ORDER BY slug`),
            ]).toEqual([
              { collection: "gone", version: 20 },
              { collection: "valid", version: 10 },
              { collection: "theirs", version: 30 },
            ])
            expect((await db.$client`SELECT count(*)::int AS n FROM account`)[0]?.n).toBe(2)
            await db.$client`DELETE FROM account WHERE id = 'b'`
          }
          expect((await migrateDb(db, folder)).applied).toEqual([
            "20261104204533_ownership_integrity",
          ])
          expect([
            ...(await db.$client`SELECT collection, version::int AS version FROM paste ORDER BY slug`),
          ]).toEqual([
            { collection: null, version: 21 },
            { collection: "valid", version: 10 },
            { collection: null, version: 31 },
          ])
          expect(
            (
              await db.$client`SELECT count(*)::int AS n FROM paste_file WHERE content = 'preserved'`
            )[0]?.n,
          ).toBe(3)
          expect(
            (await db.$client`SELECT source FROM signup_source WHERE user_id = 'owner'`)[0]?.source,
          ).toBe("preserved")
          expect((await migrateDb(db, folder)).applied).toEqual([])
        })
      } finally {
        fs.rmSync(previous, { recursive: true, force: true })
      }
    })
  }

  test("a database with main's API receipts applies the pending visit and projection migrations", async () => {
    const previous = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-before-visits-"))
    const pending = ["20261027210723_lush_archangel", "20261028075842_condemned_stephen_strange"]
    try {
      for (const entry of fs.readdirSync(folder)) {
        if (!pending.includes(entry))
          fs.cpSync(path.join(folder, entry), path.join(previous, entry), { recursive: true })
      }
      await onFreshDatabase(async (db) => {
        await migrateDb(db, previous)
        await db.$client`INSERT INTO "user" (id, name, email) VALUES ('merge-owner', 'Merge', 'merge@example.com')`
        const [saved] =
          await db.$client`INSERT INTO paste (owner_id, slug, title, visibility) VALUES ('merge-owner', 'before-visits', 'Before upgrade', 'unlisted') RETURNING id`
        await db.$client`INSERT INTO paste_file (paste_id, position, name, language, content) VALUES (${saved?.id}, 0, 'a.ts', 'typescript', 'é🙂')`
        expect((await migrateDb(db, folder)).applied).toEqual(pending)
        const [paste] =
          await db.$client`SELECT bytes, first_language FROM paste WHERE id = ${saved?.id}`
        expect(paste).toEqual({ bytes: 6, first_language: "typescript" })
        const [receipt] = await db.$client`SELECT to_regclass('public.api_receipt') as name`
        expect(receipt?.name).toBe("api_receipt")
        await db.$client`INSERT INTO paste_visit (paste_id, day) VALUES (${saved?.id}, 1)`
        expect((await db.$client`SELECT count(*)::int as n FROM paste_visit`)[0]?.n).toBe(1)
        expect((await migrateDb(db, folder)).applied).toEqual([])
      })
    } finally {
      fs.rmSync(previous, { recursive: true, force: true })
    }
  })

  test("usage migration backfills existing accounts and counts later mutations", async () => {
    const previous = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-before-usage-"))
    try {
      for (const entry of fs.readdirSync(folder)) {
        if (!entry.endsWith("_account_usage"))
          fs.cpSync(path.join(folder, entry), path.join(previous, entry), { recursive: true })
      }
      await onFreshDatabase(async (db) => {
        await migrateDb(db, previous)
        await db.$client`INSERT INTO "user" (id, name, email) VALUES ('usage-owner', 'Usage', 'usage@example.com'), ('usage-empty', 'Empty', 'empty@example.com')`
        const [saved] =
          await db.$client`INSERT INTO paste (owner_id, slug, title, visibility, bytes, deleted_at) VALUES ('usage-owner', 'usage-old', 'Old', 'private', 6, now()) RETURNING id`
        await db.$client`INSERT INTO paste_file (paste_id, position, name, language, content) VALUES (${saved?.id}, 0, 'a.txt', 'text', 'é🙂')`
        await db.$client`INSERT INTO collection (owner_id, slug, name) VALUES ('usage-owner', 'old', 'Old')`
        expect((await migrateDb(db, folder)).applied).toEqual(["20261025184435_account_usage"])
        const rows =
          await db.$client`SELECT owner_id, storage_bytes::int, paste_count::int, file_count::int, collection_count::int FROM account_usage ORDER BY owner_id`
        expect([...rows]).toEqual([
          {
            owner_id: "usage-empty",
            storage_bytes: 0,
            paste_count: 0,
            file_count: 0,
            collection_count: 0,
          },
          {
            owner_id: "usage-owner",
            storage_bytes: 6,
            paste_count: 1,
            file_count: 1,
            collection_count: 1,
          },
        ])
        await db.$client`DELETE FROM paste WHERE owner_id = 'usage-owner'`
        const [empty] =
          await db.$client`SELECT storage_bytes::int, paste_count::int, file_count::int FROM account_usage WHERE owner_id = 'usage-owner'`
        expect(empty).toEqual({ storage_bytes: 0, paste_count: 0, file_count: 0 })
      })
    } finally {
      fs.rmSync(previous, { recursive: true, force: true })
    }
  })

  test("custom links move under the @ prefix and other slugs stay", async () => {
    const previous = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-before-link-prefix-"))
    try {
      for (const entry of fs.readdirSync(folder)) {
        if (!entry.endsWith("_custom_link_prefix"))
          fs.cpSync(path.join(folder, entry), path.join(previous, entry), { recursive: true })
      }
      await onFreshDatabase(async (db) => {
        await migrateDb(db, previous)
        await db.$client`INSERT INTO "user" (id, name, email) VALUES ('owner', 'Owner', 'owner@example.com')`
        await db.$client`INSERT INTO paste (owner_id, slug, title, visibility) VALUES ('owner', 'dino/deploy', 'Custom', 'public'), ('owner', 'Ab3xY9qr', 'Generated', 'public'), ('owner', 'legacy-name', 'Top level', 'public')`
        expect((await migrateDb(db, folder)).applied).toEqual(["20261108120000_custom_link_prefix"])
        expect([...(await db.$client`SELECT slug FROM paste ORDER BY title`)]).toEqual([
          { slug: "@dino/deploy" },
          { slug: "Ab3xY9qr" },
          { slug: "legacy-name" },
        ])
      })
    } finally {
      fs.rmSync(previous, { recursive: true, force: true })
    }
  })

  test("accounts without a username get one from their display name", async () => {
    const previous = fs.mkdtempSync(path.join(os.tmpdir(), "sniptide-before-username-"))
    try {
      for (const entry of fs.readdirSync(folder)) {
        if (!entry.endsWith("_username_backfill"))
          fs.cpSync(path.join(folder, entry), path.join(previous, entry), { recursive: true })
      }
      await onFreshDatabase(async (db) => {
        await migrateDb(db, previous)
        await db.$client`INSERT INTO "user" (id, name, email, username, display_username, created_at) VALUES
          ('kept', 'Ada', 'ada@example.com', 'ada', 'Ada', now()),
          ('first', 'Dino Kupinic', 'dino@example.com', NULL, NULL, now() - interval '2 days'),
          ('second', 'dino.kupinic', 'dino2@example.com', NULL, NULL, now() - interval '1 day'),
          ('taken', 'ADA', 'ada2@example.com', NULL, NULL, now()),
          ('script', '李小龍', 'li@example.com', NULL, NULL, now())`
        expect((await migrateDb(db, folder)).applied).toEqual(["20261109190000_username_backfill"])
        const rows = await db.$client`SELECT id, username, display_username FROM "user" ORDER BY id`
        const names = Object.fromEntries(rows.map((row) => [row.id, row.username]))
        expect(names.kept).toBe("ada")
        expect(names.first).toBe("dino-kupinic")
        expect(names.second).toMatch(/^dino-kupinic-[0-9a-f]{8}$/)
        expect(names.taken).toMatch(/^ada-[0-9a-f]{8}$/)
        expect(names.script).toBe("user")
        for (const row of rows)
          if (row.id !== "kept") expect(row.display_username).toBe(row.username)
      })
    } finally {
      fs.rmSync(previous, { recursive: true, force: true })
    }
  })

  test("a fresh database gets every migration, and a second run applies none", async () => {
    await onFreshDatabase(async (db) => {
      const first = await migrateDb(db, folder)
      expect(first.applied.length).toBe(
        fs.readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory()).length,
      )
      expect(first.ahead).toEqual([])
      expect(await migrateDb(db, folder)).toEqual({ applied: [], ahead: [] })
    })
  })

  test("a failing migration rolls back the ones applied with it and changes nothing", async () => {
    await onFreshDatabase(async (db) => {
      await migrateDb(db, folder)
      const recorded = () =>
        db.$client`select name from drizzle.__drizzle_migrations order by name`.then((rows) =>
          rows.map((row) => row.name),
        )
      const before = await recorded()

      // The first extra migration is valid and the second one fails, so a half-applied upgrade
      // would leave `upgrade_probe` behind.
      const broken = folderWith({
        "99990101000000_probe": 'CREATE TABLE "upgrade_probe" ("id" integer);',
        "99990101000001_boom": 'SELECT * FROM "table_that_does_not_exist";',
      })
      await expect(migrateDb(db, broken)).rejects.toThrow()

      const [probe] = await db.$client`select to_regclass('public.upgrade_probe') as found`
      expect(probe?.found).toBeNull()
      expect(await recorded()).toEqual(before)

      // And the database still upgrades once the broken migration is gone.
      const fixed = folderWith({
        "99990101000000_probe": 'CREATE TABLE "upgrade_probe" ("id" integer);',
      })
      const report = await migrateDb(db, fixed)
      expect(report.applied).toEqual(["99990101000000_probe"])
      const [after] = await db.$client`select to_regclass('public.upgrade_probe') as found`
      expect(after?.found).toBe("upgrade_probe")
    })
  })

  test("an older build reports the migrations a newer one added", async () => {
    await onFreshDatabase(async (db) => {
      const newer = folderWith({
        "99990101000000_newer": 'CREATE TABLE "from_the_future" ("id" integer);',
      })
      await migrateDb(db, newer)
      const report = await migrateDb(db, folder)
      expect(report.applied).toEqual([])
      expect(report.ahead).toEqual(["99990101000000_newer"])
    })
  })
})

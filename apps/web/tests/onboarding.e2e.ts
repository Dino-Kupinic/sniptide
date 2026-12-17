import { createDb } from "@workspace/db"
import { onboarding, paste, user } from "@workspace/db/schema"
import { eq } from "drizzle-orm"
import { expect } from "e2e"

import { databaseUrl } from "./environment"
import { test } from "./fixtures"

async function withAccount<T>(
  email: string,
  run: (db: ReturnType<typeof createDb>, id: string) => Promise<T>,
) {
  const db = createDb(databaseUrl())
  try {
    const [account] = await db.select({ id: user.id }).from(user).where(eq(user.email, email))
    if (!account) throw new Error(`No test account for ${email}.`)
    return await run(db, account.id)
  } finally {
    await db.$client.end()
  }
}

test("the welcome setup chooses paste defaults and saves a first paste", async ({
  account,
  app,
  screen,
}) => {
  await withAccount(account.email, (db, id) =>
    db.delete(onboarding).where(eq(onboarding.userId, id)),
  )
  await app.open("/welcome")

  await expect(screen.getByText("Step 1 of 5")).toBeVisible()
  await screen.getByText("A friend").tap()
  await screen.getByRole("button", "Continue").tap()
  await screen.getByText("Sharing code and logs with people").tap()
  await screen.getByRole("button", "Continue").tap()

  await expect(screen.getByRole("heading", "Choose how new pastes start")).toBeVisible()
  await screen.getByText("Private", { exact: true }).tap()
  await screen.getByRole("button", "Continue").tap()

  await expect(screen.getByRole("heading", "Save your first paste")).toBeVisible()
  await expect(screen.getByText("Saves as Private and expires after 1 week.")).toBeVisible()
  await screen.getByRole("button", "Save paste").tap()
  await expect(screen.getByText("Saved “My first paste”")).toBeVisible()
  await app.screenshot("welcome-first-paste-saved")

  const saved = await withAccount(account.email, async (db, id) => {
    const [preferences] = await db
      .select({ preferences: user.preferences })
      .from(user)
      .where(eq(user.id, id))
    const pastes = await db
      .select({ title: paste.title, visibility: paste.visibility })
      .from(paste)
      .where(eq(paste.ownerId, id))
    return { preferences: JSON.parse(String(preferences?.preferences)), pastes }
  })
  expect(saved.preferences.defaultVisibility).toBe("private")
  expect(saved.pastes).toEqual([{ title: "My first paste", visibility: "private" }])

  await screen.getByRole("button", "Continue").tap()
  await expect(screen.getByText("Step 5 of 5")).toBeVisible()
  await expect(screen.getByRole("heading", "Connect an agent")).toBeVisible()
  await screen.getByRole("button", "Back").tap()
  await expect(screen.getByText("Saved “My first paste”")).toBeVisible()
})

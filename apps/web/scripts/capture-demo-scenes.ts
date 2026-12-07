// Screenshots every demo scene (lib/demo/scenes.ts) at desktop and phone sizes in light and dark,
// for posts and docs. It signs in through /demo, so it needs an instance with DEMO_MODE=true.
//
//   bun scripts/capture-demo-scenes.ts [--base https://demo.sniptide.com] [--out demo-scenes]
//     [--scene revisions] [--device desktop] [--theme dark] [--browser /usr/bin/google-chrome]
//
// Run `bun run test:e2e:install` once first to download Chromium, or pass --browser.
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"
import { parseArgs } from "node:util"
import { type Browser, chromium, type Page } from "playwright-core"
import { DEMO_SCENES, demoSceneUrl } from "@/lib/demo/scenes"

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
} as const
const THEMES = ["light", "dark"] as const

const { values } = parseArgs({
  options: {
    base: { type: "string", default: "http://localhost:3000" },
    out: { type: "string", default: "demo-scenes" },
    scene: { type: "string", multiple: true },
    device: { type: "string", multiple: true },
    theme: { type: "string", multiple: true },
    // A Chrome or Chromium to use instead of the one `bun run test:e2e:install` downloads.
    browser: { type: "string" },
  },
})

const base = values.base.replace(/\/$/, "")
const scenes = DEMO_SCENES.filter((scene) => !values.scene || values.scene.includes(scene.id))
const devices = (Object.keys(VIEWPORTS) as (keyof typeof VIEWPORTS)[]).filter(
  (device) => !values.device || values.device.includes(device),
)
const themes = THEMES.filter((theme) => !values.theme || values.theme.includes(theme))
if (scenes.length === 0) {
  console.error(`No scene matches. Choose from: ${DEMO_SCENES.map((scene) => scene.id).join(", ")}`)
  process.exit(1)
}

// Signs in to the demo in a fresh browser context and screenshots every scene at one size and theme.
async function capture(
  browser: Browser,
  device: keyof typeof VIEWPORTS,
  theme: (typeof THEMES)[number],
) {
  const context = await browser.newContext({
    viewport: VIEWPORTS[device],
    colorScheme: theme,
    deviceScaleFactor: 2,
    isMobile: device === "mobile",
    hasTouch: device === "mobile",
    reducedMotion: "reduce",
  })
  // The app follows the system theme unless the visitor picked one, so pin it.
  await context.addInitScript((value) => localStorage.setItem("theme", value), theme)
  const page = await context.newPage()

  try {
    const signIn = await page.goto(`${base}/demo`)
    if (!signIn?.ok()) {
      throw new Error(
        `${base}/demo answered ${signIn?.status()}. Point --base at an instance with DEMO_MODE=true.`,
      )
    }
    for (const scene of scenes) {
      await page.goto(`${base}${scene.path}`, { waitUntil: "networkidle" })
      if (scene.open) await press(page, scene.id, scene.open)
      const file = path.join(values.out, `${scene.id}-${device}-${theme}.png`)
      await page.screenshot({ path: file })
      console.info(file)
    }
  } finally {
    await context.close()
  }
}

async function press(page: Page, sceneId: string, name: string) {
  try {
    await page.getByRole("button", { name }).first().click({ timeout: 5_000 })
    await page.waitForLoadState("networkidle")
  } catch {
    console.warn(`${sceneId}: couldn't press "${name}"`)
  }
}

await mkdir(values.out, { recursive: true })
const browser = await chromium.launch({ executablePath: values.browser })
try {
  for (const device of devices) {
    for (const theme of themes) await capture(browser, device, theme)
  }
} finally {
  await browser.close()
}

const captions = scenes.map(
  (scene) => `${scene.id}: ${scene.caption}\n  ${demoSceneUrl(base, scene)}`,
)
await writeFile(path.join(values.out, "captions.txt"), `${captions.join("\n\n")}\n`)

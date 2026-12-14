import "server-only"

import { type Config, getConfig } from "@/lib/config"
import { RELEASES_URL } from "@/lib/release-links"
import { isHostedInstance } from "@/lib/support/report"
import { deploymentVersion } from "@/lib/support/server"

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export const LATEST_RELEASE_API =
  "https://api.github.com/repos/Dino-Kupinic/sniptide/releases/latest"

const FRESH_MS = 6 * 60 * 60 * 1000
const RETRY_MS = 60 * 60 * 1000
const TIMEOUT_MS = 3000

export type LatestRelease = { version: string; url: string }

export type ReleaseStatus = {
  current: string | null

  build: string

  latest: LatestRelease | null

  checked: boolean
  updateAvailable: boolean
}

export function currentRelease(version = process.env.SNIPTIDE_VERSION): string | null {
  const match = version?.trim().match(SEMVER)
  return match ? match[0].replace(/^v/, "") : null
}

function parse(version: string) {
  const match = version.match(SEMVER)
  if (!match) return null
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ?? null,
  }
}

export function isNewer(candidate: string, installed: string) {
  const a = parse(candidate)
  const b = parse(installed)
  if (!a || !b) return false
  for (let index = 0; index < 3; index++) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0)
    if (difference !== 0) return difference > 0
  }
  if (a.pre === b.pre) return false
  if (a.pre === null) return true
  if (b.pre === null) return false
  return a.pre.localeCompare(b.pre, "en", { numeric: true }) > 0
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export async function fetchLatestRelease(fetcher: Fetch = fetch): Promise<LatestRelease | null> {
  try {
    const response = await fetcher(LATEST_RELEASE_API, {
      headers: { accept: "application/vnd.github+json", "user-agent": "sniptide-update-check" },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    })
    if (!response.ok) return null
    const body = (await response.json()) as { tag_name?: unknown; html_url?: unknown }
    const version = typeof body.tag_name === "string" ? currentRelease(body.tag_name) : null
    if (!version) return null

    const url =
      typeof body.html_url === "string" && body.html_url.startsWith(`${RELEASES_URL}/`)
        ? body.html_url
        : `${RELEASES_URL}/tag/v${version}`
    return { version, url }
  } catch {
    return null
  }
}

let cached: { value: LatestRelease | null; until: number } | null = null
let pending: Promise<LatestRelease | null> | null = null

export async function latestRelease({
  fetcher = fetch,
  now = Date.now(),
}: {
  fetcher?: Fetch
  now?: number
} = {}): Promise<LatestRelease | null> {
  if (cached && cached.until > now) return cached.value
  pending ??= fetchLatestRelease(fetcher).then((value) => {
    cached = { value, until: now + (value ? FRESH_MS : RETRY_MS) }
    pending = null
    return value
  })
  return pending
}

export function resetReleaseCache() {
  cached = null
  pending = null
}

export async function releaseStatus(
  config: Config = getConfig(),
  options: { fetcher?: Fetch; now?: number; version?: string } = {},
): Promise<ReleaseStatus> {
  const current = currentRelease(options.version ?? process.env.SNIPTIDE_VERSION)
  const build = deploymentVersion()
  const check = config.updateCheck && !isHostedInstance(config.appUrl) && current !== null
  const latest = check ? await latestRelease(options) : null
  return {
    current,
    build,
    latest,
    checked: check,
    updateAvailable: Boolean(current && latest && isNewer(latest.version, current)),
  }
}

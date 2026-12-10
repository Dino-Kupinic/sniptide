import "server-only"

import { type Config, getConfig } from "@/lib/config"
import { RELEASES_URL } from "@/lib/release-links"
import { isHostedInstance } from "@/lib/support/report"
import { deploymentVersion } from "@/lib/support/server"

// Release builds of the Docker image carry their version (publish-docker.yml passes the tag as
// SNIPTIDE_VERSION, and next.config.ts embeds it). Local, CI and hosted builds are made before a
// version exists, so they only know their commit.
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

export const LATEST_RELEASE_API =
  "https://api.github.com/repos/Dino-Kupinic/sniptide/releases/latest"

// GitHub allows 60 unauthenticated requests an hour per address. One check every six hours per
// process stays far below that, and a failed check waits an hour so an offline server doesn't
// retry on every visit to Settings.
const FRESH_MS = 6 * 60 * 60 * 1000
const RETRY_MS = 60 * 60 * 1000
const TIMEOUT_MS = 3000

export type LatestRelease = { version: string; url: string }

export type ReleaseStatus = {
  // The release this server runs, such as "0.121.0", or null for a build without one.
  current: string | null
  // The commit (or build label) the server was built from, for builds without a release.
  build: string
  // The newest stable release, or null when the check is off, hosted, or failed.
  latest: LatestRelease | null
  // Whether this server asked for the latest release, so a null `latest` means the check failed.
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

// True when `candidate` is a later release than `installed`. A pre-release sorts before the
// release it leads up to, so 1.3.0-beta.1 sees 1.3.0 as newer.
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
    // Only link to the project's own release pages, whatever the response says.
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

// The latest release, checked at most once per FRESH_MS in this process. Concurrent visits share
// one request.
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

// What Settings shows about this server's version. Only a self-hosted server with a release
// version and UPDATE_CHECK on asks GitHub for the latest release: the hosted service updates
// itself, and a build without a version has nothing to compare.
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

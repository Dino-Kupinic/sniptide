export const GUEST_CLAIM_PATH = "/new?claim=1"

export const GUEST_CLAIM_SCOPE = "guest-claim"

export function afterSignIn(next: string | string[] | undefined) {
  return typeof next === "string" && isReturnTarget(next) ? next : "/dashboard"
}

function isReturnTarget(path: string) {
  return (
    /^\/oauth\/authorize(?:\?[^#\\]*)?$/.test(path) ||
    /^\/new(?:\?template=[a-z0-9-]{1,64})?$/.test(path) ||
    path === GUEST_CLAIM_PATH ||
    /^\/api\/notifications\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/open$/i.test(
      path,
    )
  )
}

export const RETURN_TO_HEADER = "x-sniptide-return-to"

export function signInPath(path: string | null) {
  return path && isReturnTarget(path) ? `/sign-in?next=${encodeURIComponent(path)}` : "/sign-in"
}

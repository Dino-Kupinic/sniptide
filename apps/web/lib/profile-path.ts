export function profilePath(handle: string) {
  return `/@${handle.replace(/^@/, "").toLowerCase()}`
}

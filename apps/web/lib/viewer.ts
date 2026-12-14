import { initials } from "@/lib/format"

export interface ViewerSummary {
  id: string
  name: string
  email: string
  username: string | null
  image: string | null
  initials: string
}

interface SessionUser {
  id: string
  name: string
  email: string
  username?: string | null
  displayUsername?: string | null
  image?: string | null
}

export function viewerFromUser(user: SessionUser): ViewerSummary {
  const name = user.name || user.displayUsername || user.username || user.email

  return {
    id: user.id,
    name,
    email: user.email,
    username: user.username ?? null,
    image: user.image ?? null,
    initials: initials(name),
  }
}

export function firstName(name: string) {
  return name.split(/[\s._-]/)[0] || "there"
}

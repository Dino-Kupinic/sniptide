import { getSession } from "@/lib/auth"
import { viewerFromUser, type ViewerSummary } from "@/lib/viewer"

export async function currentViewer(): Promise<ViewerSummary | null> {
  try {
    const session = await getSession()

    return session ? viewerFromUser(session.user) : null
  } catch {
    return null
  }
}

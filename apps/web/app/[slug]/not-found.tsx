import { getTranslations } from "next-intl/server"

import { currentViewer } from "@/components/not-found/current-viewer"
import { ShareNotFound } from "@/components/not-found/share-not-found"
import { PublicHeader } from "@/components/public-header"

export async function generateMetadata() {
  const t = await getTranslations("NotFound")
  return { title: `${t("shareHeading")} · Sniptide` }
}

export default async function ShareLinkNotFound() {
  const viewer = await currentViewer()

  return (
    <div className="flex min-h-dvh flex-col bg-background dark:bg-sidebar">
      <PublicHeader signedIn={viewer !== null} className="h-14 border-b border-border lg:h-16" />
      <ShareNotFound />
    </div>
  )
}

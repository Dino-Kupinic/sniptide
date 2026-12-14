import { getTranslations } from "next-intl/server"

import { currentViewer } from "@/components/not-found/current-viewer"
import { NotFoundContent } from "@/components/not-found/not-found-content"
import { FallbackPageTopBar } from "@/components/shell/page-header"

export async function generateMetadata() {
  const t = await getTranslations("NotFound")
  return { title: t("title") }
}

export default async function AppNotFound() {
  return (
    <>
      <FallbackPageTopBar />
      <div className="flex flex-1 flex-col">
        <NotFoundContent viewer={await currentViewer()} />
      </div>
    </>
  )
}

"use client"

import { useTranslations } from "next-intl"

function LoadingStatus() {
  const t = useTranslations("Workspace")
  return (
    <span role="status" className="sr-only">
      {t("loading")}
    </span>
  )
}

export function LoadingScreen({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LoadingStatus />
      <div data-slot="loading" className="contents" inert>
        {children}
      </div>
    </>
  )
}

"use client"

import { ErrorContent } from "@/components/error/error-content"
import { FallbackPageTopBar } from "@/components/shell/page-header"

// An uncaught error on a signed-in page. It renders inside the app shell, so the sidebar stays and
// the visitor can go elsewhere without a reload.
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <>
      <FallbackPageTopBar />
      <div className="flex flex-1 flex-col">
        <ErrorContent digest={error.digest} retry={retry} home="/dashboard" />
      </div>
    </>
  )
}

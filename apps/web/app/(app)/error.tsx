"use client"

import { ErrorContent } from "@/components/error/error-content"
import { FallbackPageTopBar } from "@/components/shell/page-header"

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

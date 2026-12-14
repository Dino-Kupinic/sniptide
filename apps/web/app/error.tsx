"use client"

import { ErrorContent } from "@/components/error/error-content"

export default function RootError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  return (
    <main className="flex min-h-dvh flex-col bg-background dark:bg-sidebar">
      <ErrorContent digest={error.digest} retry={retry} home="/" />
    </main>
  )
}

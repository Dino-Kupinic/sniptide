"use client"

import * as React from "react"

export function ConsentForm({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  const [pending, setPending] = React.useState(false)

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    form.set("decision", submitter?.value ?? "deny")
    setPending(true)
    const body = new URLSearchParams()
    for (const [key, value] of form) if (typeof value === "string") body.set(key, value)
    const redirect = await fetch(event.currentTarget.action, {
      method: "POST",
      headers: { accept: "application/json" },
      body,
    })
      .then((response) => response.json() as Promise<{ redirect?: string }>)
      .then((result) => result.redirect)
      .catch(() => undefined)
    if (redirect) return window.location.assign(redirect)
    setPending(false)
    window.location.reload()
  }

  return (
    <form
      method="post"
      action="/api/oauth/authorize"
      onSubmit={onSubmit}
      aria-busy={pending}
      className={className}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
    </form>
  )
}

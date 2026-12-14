import type * as React from "react"

export function PasteGate({
  slug,
  icon,
  title,
  description,
  children,
}: {
  slug: string
  icon: React.ReactNode
  title: string
  description: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section
      aria-labelledby="paste-gate-title"
      className="flex w-full max-w-[400px] flex-col self-center overflow-hidden rounded-lg border border-border bg-card shadow-(--dialog-shadow)"
    >
      <div className="flex flex-col gap-5 p-6">
        <div className="flex flex-col gap-2">
          <h1
            id="paste-gate-title"
            className="font-heading text-xl leading-7 font-bold tracking-[-0.02em]"
          >
            {title}
          </h1>
          <div className="flex flex-col gap-2 text-sm text-muted-foreground">{description}</div>
        </div>
        {children}
      </div>
      <p className="flex min-w-0 items-center gap-2 border-t border-border bg-sidebar px-6 py-3 text-[13px] text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0">
        {icon}
        <span className="min-w-0 truncate font-mono">/{slug}</span>
      </p>
    </section>
  )
}

export function GateLayout({
  children,
  after,
}: {
  children: React.ReactNode
  after?: React.ReactNode
}) {
  return (
    <div className="flex flex-1 flex-col gap-6">
      <div className="flex flex-1 items-center justify-center">{children}</div>
      {after ? <div className="flex justify-center">{after}</div> : null}
    </div>
  )
}

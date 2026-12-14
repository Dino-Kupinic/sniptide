import { cn } from "@sniptide/ui/lib/utils"
import type { CSSProperties } from "react"

const FILLS = 6

function avatarFill(seed: string) {
  let hash = 0
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return (Math.abs(hash) % FILLS) + 1
}

export function UserAvatar({
  person,
  className,
}: {
  person: { id: string; image?: string | null }
  className?: string
}) {
  const fill = avatarFill(person.id)
  return (
    <span
      data-slot="avatar"
      aria-hidden="true"
      className={cn(
        "relative inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md bg-foreground text-xs font-semibold text-background select-none",
        className,
      )}
      style={
        {
          backgroundColor: `var(--avatar-${fill})`,
          color: `var(--avatar-${fill}-foreground)`,
        } as CSSProperties
      }
    >
      <svg viewBox="0 0 32 32" className="size-full" fill="currentColor" aria-hidden="true">
        <circle cx="16" cy="12.5" r="6" />
        <path d="M4 32c0-7.2 5.4-11.5 12-11.5S28 24.8 28 32z" />
      </svg>
      {person.image ? (
        <img
          src={person.image}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  )
}

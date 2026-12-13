import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import Link from "next/link"

// Buttons on the 404 pages. `external` renders a plain <a> for the public share 404, which can be
// served from a different domain than the app (see getAppOrigin) where <Link> would prefetch.
export function NotFoundButton({
  href,
  outline,
  external,
  children,
}: {
  href: string
  outline?: boolean
  external?: boolean
  children: React.ReactNode
}) {
  const className = buttonVariants({ variant: outline ? "outline" : "default", size: "xl" })
  if (external) {
    return (
      <a href={href} className={className}>
        {children}
      </a>
    )
  }
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  )
}

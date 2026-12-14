import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import Link from "next/link"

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

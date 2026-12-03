import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { Spinner } from "@sniptide/ui/components/spinner"
import { buttonVariants } from "@sniptide/ui/lib/button-variants"
import type { VariantProps } from "class-variance-authority"
import { cn } from "cn"

// `loading` is the shared in-flight state: a spinner stands in for the button's icon, the button
// stays focused and ignores clicks, and screen readers hear aria-busy. Keep the label as it is, or
// swap it for a "Saving…" style one.
function Button({
  className,
  variant = "default",
  size = "default",
  loading = false,
  disabled,
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants> & { loading?: boolean }) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-loading={loading ? "" : undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      focusableWhenDisabled={loading}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </ButtonPrimitive>
  )
}

export { Button, buttonVariants }

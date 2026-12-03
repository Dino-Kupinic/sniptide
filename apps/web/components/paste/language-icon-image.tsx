import { cn } from "@sniptide/ui/lib/utils"

// Renders a language logo from public/languages without importing the full language catalog in
// client bundles that only display pre-resolved language metadata.
export function LanguageIconImage({
  icon,
  iconLight,
  className,
}: {
  icon: string
  iconLight?: boolean
  className?: string
}) {
  const image = (src: string, variant?: string) => (
    <img
      src={src}
      alt=""
      width={16}
      height={16}
      loading="lazy"
      decoding="async"
      draggable={false}
      className={cn("size-full select-none", variant)}
    />
  )
  return (
    <span aria-hidden="true" className={cn("inline-flex size-4 shrink-0", className)}>
      {iconLight ? (
        <>
          {image(`/languages/${icon}-light.svg`, "dark:hidden")}
          {image(`/languages/${icon}.svg`, "hidden dark:block")}
        </>
      ) : (
        image(`/languages/${icon}.svg`)
      )}
    </span>
  )
}

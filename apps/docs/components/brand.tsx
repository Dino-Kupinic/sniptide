import { markStripes, wordmarkPath } from "@sniptide/ui/lib/logo-paths"
import { cn } from "@sniptide/ui/lib/utils"
import { useId } from "react"

type Stop = [offset: number, color: string]

function Gradient({
  id,
  stops,
  vertical,
}: {
  id: string
  stops: Stop[]
  vertical: [number, number]
}) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1={vertical[0]} x2="0" y2={vertical[1]}>
        {stops.map(([offset, color]) => (
          <stop key={offset} offset={offset} stopColor={color} />
        ))}
      </linearGradient>
    </defs>
  )
}

export function LogoMark({ className, stops }: { className?: string; stops?: Stop[] }) {
  const id = useId()
  return (
    <svg viewBox="2 2 20 19.27" aria-hidden="true" className={cn("shrink-0", className)}>
      {stops && <Gradient id={id} stops={stops} vertical={[0, 1]} />}
      <g fill={stops ? `url(#${id})` : "currentColor"}>
        {markStripes.map((points) => (
          <polygon key={points} points={points} />
        ))}
      </g>
    </svg>
  )
}

export function Wordmark({ className, stops }: { className?: string; stops?: Stop[] }) {
  const id = useId()
  return (
    <svg viewBox="1341 238 4340 683" aria-hidden="true" className={cn("shrink-0", className)}>
      {/* The path is drawn upside down and flipped back, so the gradient runs bottom to top. */}
      {stops && <Gradient id={id} stops={stops} vertical={[1, 0]} />}
      <g
        transform="translate(0,1080) scale(0.1,-0.1)"
        fill={stops ? `url(#${id})` : "currentColor"}
      >
        <path d={wordmarkPath} />
      </g>
    </svg>
  )
}

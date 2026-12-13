"use client"

import { cn } from "@sniptide/ui/lib/utils"
import type { ComponentProps } from "react"

import { hatchedFillStyle } from "@/lib/dither/style"
import { cssColor, MOTION } from "@/lib/dither/tokens"

interface ProgressBarProps extends Omit<ComponentProps<"div">, "children"> {
  label: string
  value: number
  max?: number
  valueText?: string
  color?: string
  cell?: number
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

export const ProgressBar = ({
  label,
  value,
  max = 100,
  valueText,
  color = "--primary",
  cell,
  className,
  ...props
}: ProgressBarProps) => {
  const limit = Math.max(max, 1e-9)
  const ratio = clamp01(value / limit)
  const readout = valueText ?? `${Math.round(ratio * 100)}%`
  const length = cell === undefined ? "var(--dither-cell)" : `${cell}px`

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemax={max}
      aria-valuemin={0}
      aria-valuenow={Math.min(max, Math.max(0, value))}
      aria-valuetext={readout}
      className={cn("flex w-full flex-col gap-2", className)}
      {...props}
    >
      <div aria-hidden="true" className="relative">
        <div className="relative w-full overflow-hidden" style={{ height: `calc(${length} * 2)` }}>
          <div
            className="absolute inset-0"
            style={{
              backgroundColor: `color-mix(in oklab, ${cssColor(color)} 16%, transparent)`,
            }}
          />
          <div
            className="absolute inset-y-0 left-0 transition-[width] motion-reduce:transition-none starting:w-0"
            style={{
              width: `${ratio * 100}%`,
              transitionDuration: `${MOTION.slow}ms`,
              transitionTimingFunction: MOTION.ease,
            }}
          >
            <div className="absolute inset-0" style={hatchedFillStyle({ cell: length, color })} />
            {ratio > 0 ? (
              <div
                className="absolute inset-y-0 right-0"
                style={{ backgroundColor: cssColor(color), width: length }}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}

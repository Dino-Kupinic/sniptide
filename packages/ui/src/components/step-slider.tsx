"use client"

import { Slider } from "@base-ui/react/slider"
import { cn } from "cn"
import type * as React from "react"

function StepSlider<Value extends string>({
  value,
  onValueChange,
  options,
  className,
  ...props
}: {
  value: Value
  onValueChange: (value: Value) => void
  options: { value: Value; label: string; valueLabel?: React.ReactNode }[]
  className?: string
  "aria-label"?: string
  "aria-labelledby"?: string
  disabled?: boolean
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )
  const last = options.length - 1
  const current = options[index]

  return (
    <Slider.Root
      value={index}
      min={0}
      max={last}
      step={1}
      thumbAlignment="edge"
      onValueChange={(next) => {
        const option = options[next as number]
        if (option && option.value !== value) onValueChange(option.value)
      }}
      className={cn("flex flex-col gap-2", className)}
      disabled={props.disabled}
    >
      <span
        key={current?.value}
        aria-hidden="true"
        className="animate-pop text-center text-sm font-medium text-link motion-reduce:animate-none"
      >
        {current?.valueLabel ?? current?.label}
      </span>
      <Slider.Control className="flex touch-none items-center select-none data-disabled:opacity-50">
        <Slider.Track className="relative h-6 w-full rounded-md bg-muted">
          <Slider.Indicator className="rounded-l-md bg-primary transition-[width] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] in-data-dragging:transition-none motion-reduce:transition-none" />
          {options.map((option, stop) => (
            <span
              key={option.value}
              aria-hidden="true"

              style={{ left: `calc(16px + (100% - 32px) * ${last === 0 ? 0 : stop / last})` }}
              className={cn(
                "pointer-events-none absolute top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full",
                stop < index ? "bg-primary-foreground/70" : "bg-muted-foreground/50",
              )}
            />
          ))}
          <Slider.Thumb
            aria-label={props["aria-label"]}
            aria-labelledby={props["aria-labelledby"]}
            getAriaValueText={(_, stop) => options[stop]?.label ?? ""}
            className="h-6 w-8 rounded-md border border-border bg-background shadow-[0_1px_3px_rgb(0_0_0/0.18)] outline-none transition-[left,scale] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] focus-visible:ring-3 focus-visible:ring-ring/30 active:scale-110 data-dragging:scale-110 data-dragging:transition-[scale] motion-reduce:transition-none dark:bg-foreground"
          />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}

export { StepSlider }

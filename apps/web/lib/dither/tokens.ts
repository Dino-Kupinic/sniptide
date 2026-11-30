/** A colour as red, green, blue and alpha, each in [0, 1]. */
export type Rgba = readonly [number, number, number, number]

export const cssColor = (value: string): string =>
  value.startsWith("--") ? `var(${value})` : value

export const MOTION = {
  ease: "cubic-bezier(0.23, 1, 0.32, 1)",
  slow: 600,
} as const

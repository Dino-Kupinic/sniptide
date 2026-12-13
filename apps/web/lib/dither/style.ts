import type { CSSProperties } from "react"

import { cssColor } from "@/lib/dither/tokens"

// Rising diagonals, one cell wide, four cells apart.
const HATCHED_SIZE = 4
const HATCHED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${HATCHED_SIZE} ${HATCHED_SIZE}" shape-rendering="crispEdges"><path d="M3 0h1v1h-1zM2 1h1v1h-1zM1 2h1v1h-1zM0 3h1v1h-1z"/></svg>`
const HATCHED_IMAGE = `url("data:image/svg+xml,${encodeURIComponent(HATCHED_SVG)}")`

const times = (cell: number | string, count: number) =>
  typeof cell === "number" ? `${cell * count}px` : `calc(${cell} * ${count})`

/** Inline styles that paint an element with a hatched dither mask. */
export const hatchedFillStyle = ({
  color,
  cell = "var(--dither-cell)",
}: {
  color: string
  cell?: number | string
}): CSSProperties => {
  const tile = times(cell, HATCHED_SIZE)
  return {
    WebkitMaskImage: HATCHED_IMAGE,
    WebkitMaskSize: tile,
    backgroundColor: cssColor(color),
    maskImage: HATCHED_IMAGE,
    maskSize: tile,
  }
}

"use client"

import { cn } from "@sniptide/ui/lib/utils"
import * as React from "react"

import { subscribeToTheme } from "@/lib/dither/color"
import { usePrefersReducedMotion } from "@/lib/dither/motion"

// The Game of Life behind the auth screens' pitch card, from the "Night, pink with blue trails"
// preview loop: live cells in --pink, and the trails they leave fading through --primary. The
// field wraps at every edge, reseeds a patch when it runs low, and the pointer sows new cells as
// it moves. Under reduced motion it draws one generation and sowing only adds cells. A backdrop
// behind content people read, such as the paste view, passes a lower `speed` and turns
// `interactive` off so the field drifts slowly and never reacts to the reader's pointer.

const cellSize = 8
const decay = 0.55
const sparse = 0.012

export function LifeField({
  className,
  density = 0.11,
  fps = 30,
  speed = 4,
  interactive = true,
}: {
  className?: string
  density?: number
  fps?: number
  /** Generations per second. */
  speed?: number
  /** Whether the pointer sows new cells as it moves. */
  interactive?: boolean
}) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const reduce = usePrefersReducedMotion()

  React.useEffect(() => {
    const canvas = ref.current
    const host = canvas?.parentElement
    const context = canvas?.getContext("2d")
    if (!canvas || !host || !context) return

    let columns = 0
    let rows = 0
    let cells = new Uint8Array(0)
    let glow = new Float32Array(0)
    let previous = new Float32Array(0)
    let live = ""
    let trail = ""

    const index = (x: number, y: number) =>
      ((y + rows) % rows) * columns + ((x + columns) % columns)

    function sow(x0: number, y0: number, width: number, height: number, chance: number) {
      for (let y = y0; y < y0 + height; y++) {
        for (let x = x0; x < x0 + width; x++) {
          if (Math.random() >= chance) continue
          const k = index(x, y)
          cells[k] = 1
          glow[k] = 1
          previous[k] = 1
        }
      }
    }

    function countNeighbours(x: number, y: number) {
      let neighbours = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx || dy) neighbours += cells[index(x + dx, y + dy)] ?? 0
        }
      }
      return neighbours
    }

    function step() {
      const next = new Uint8Array(cells.length)
      let population = 0
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
          const neighbours = countNeighbours(x, y)
          const k = y * columns + x
          const alive = neighbours === 3 || (cells[k] === 1 && neighbours === 2)
          next[k] = alive ? 1 : 0
          if (alive) population++
        }
      }
      cells = next
      previous = glow
      glow = glow.map((value, k) => (cells[k] ? 1 : value * decay))
      if (population < cells.length * sparse) {
        sow(Math.floor(Math.random() * columns), Math.floor(Math.random() * rows), 10, 10, 0.3)
      }
    }

    function draw(progress: number) {
      if (!canvas || !context) return
      context.clearRect(0, 0, canvas.width, canvas.height)
      for (let k = 0; k < glow.length; k++) {
        const before = previous[k] ?? 0
        const value = before + ((glow[k] ?? 0) - before) * progress
        if (value < 0.03) continue
        const x = (k % columns) * cellSize
        const y = Math.floor(k / columns) * cellSize
        context.globalAlpha = Math.min(value, 0.7) * 0.6
        context.fillStyle = trail
        context.fillRect(x, y, cellSize - 1, cellSize - 1)
        const bright = Math.max(0, (value - 0.6) / 0.4) * 0.5
        if (bright > 0) {
          context.globalAlpha = bright
          context.fillStyle = live
          context.fillRect(x, y, cellSize - 1, cellSize - 1)
        }
      }
      context.globalAlpha = 1
    }

    function resize() {
      if (!canvas || !host || !context) return
      const { width, height } = host.getBoundingClientRect()
      if (width <= 0 || height <= 0) {
        columns = 0
        rows = 0
        return
      }
      const ratio = window.devicePixelRatio || 1
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      const style = getComputedStyle(canvas)
      live = style.getPropertyValue("--pink").trim()
      trail = style.getPropertyValue("--primary").trim()
      const nextColumns = Math.ceil(width / cellSize)
      const nextRows = Math.ceil(height / cellSize)
      if (nextColumns !== columns || nextRows !== rows) {
        columns = nextColumns
        rows = nextRows
        cells = new Uint8Array(columns * rows)
        glow = new Float32Array(cells.length)
        previous = new Float32Array(cells.length)
        sow(0, 0, columns, rows, density)
        // A few generations in, the soup has settled into recognisable shapes.
        for (let i = 0; i < 12; i++) step()
      }
      draw(1)
    }

    let last: number | undefined
    function onPointerMove(event: PointerEvent) {
      if (!canvas) return
      const box = canvas.getBoundingClientRect()
      const x = Math.floor((event.clientX - box.left) / cellSize)
      const y = Math.floor((event.clientY - box.top) / cellSize)
      if (x < 0 || y < 0 || x >= columns || y >= rows) return
      const key = index(x, y)
      if (key === last) return
      last = key
      sow(x - 1, y - 1, 3, 3, 0.55)
      if (reduce) draw(1)
    }

    let frame = 0
    let unwatchTheme: (() => void) | undefined
    let observer: ResizeObserver | undefined
    let idleHandle: number | undefined
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    // Defer canvas sizing and initial generations until after hydration/paint so the backdrop
    // never competes with LCP or code visibility.
    const start = () => {
      if (stopped) return
      resize()
      unwatchTheme = subscribeToTheme(resize)
      observer = new ResizeObserver(resize)
      observer.observe(host)
      if (interactive) window.addEventListener("pointermove", onPointerMove)

      if (!reduce) {
        let elapsed = 0
        let before = performance.now()
        let painted = 0
        const tick = (now: number) => {
          // A hidden tab pauses requestAnimationFrame, so cap the catch-up after it returns.
          elapsed += Math.min(now - before, 250)
          before = now
          if (columns > 0 && rows > 0) {
            const interval = 1000 / speed
            while (elapsed >= interval) {
              step()
              elapsed -= interval
            }
            if (now - painted >= 1000 / fps) {
              draw(elapsed / interval)
              painted = now
            }
          }
          frame = requestAnimationFrame(tick)
        }
        frame = requestAnimationFrame(tick)
      }
    }

    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(start, { timeout: 600 })
    } else {
      timeoutHandle = setTimeout(start, 100)
    }

    return () => {
      stopped = true
      if (idleHandle !== undefined) window.cancelIdleCallback(idleHandle)
      if (timeoutHandle !== undefined) clearTimeout(timeoutHandle)
      cancelAnimationFrame(frame)
      observer?.disconnect()
      unwatchTheme?.()
      window.removeEventListener("pointermove", onPointerMove)
    }
  }, [density, fps, speed, interactive, reduce])

  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0", className)}>
      <canvas ref={ref} className="size-full" />
    </div>
  )
}

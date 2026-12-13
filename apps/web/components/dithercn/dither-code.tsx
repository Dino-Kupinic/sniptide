"use client"

import { useEffect, useRef, useState } from "react"

import { useDitherColor } from "@/lib/dither/color"
import { isInked } from "@/lib/dither/matrices"
import type { Rgba } from "@/lib/dither/tokens"

const STILL_SWEEP = 0.7 * 1.8 - 0.3

/** Cell kinds: 0 empty, 1 face, 2 and up the extruded side (2 = nearest the face). */
interface Raster {
  cols: number
  rows: number
  kind: Uint8Array
  depth: Float32Array
}

const rasterise = ({
  code,
  font,
  cols,
  rows,
  extrude,
}: {
  code: string
  font: string
  cols: number
  rows: number
  extrude: number
}): Raster | null => {
  const scale = 4
  const canvas = document.createElement("canvas")
  canvas.width = cols * scale
  canvas.height = rows * scale
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) {
    return null
  }
  const pad = extrude + 1
  context.font = `700 100px ${font}`
  const metrics = context.measureText(code)
  const ascent = metrics.actualBoundingBoxAscent
  const descent = metrics.actualBoundingBoxDescent
  const width = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight
  const size = Math.min(
    ((cols - pad - 1) * scale) / (width / 100),
    ((rows - pad - 1) * scale) / ((ascent + descent) / 100),
  )
  context.font = `700 ${size}px ${font}`
  const fitted = context.measureText(code)
  const glyphHeight = fitted.actualBoundingBoxAscent + fitted.actualBoundingBoxDescent
  const glyphWidth = fitted.actualBoundingBoxLeft + fitted.actualBoundingBoxRight
  const left = ((cols - pad) * scale - glyphWidth) / 2
  const top = ((rows - pad) * scale - glyphHeight) / 2
  context.fillStyle = "#000"
  context.fillText(code, left + fitted.actualBoundingBoxLeft, top + fitted.actualBoundingBoxAscent)
  const { data } = context.getImageData(0, 0, cols * scale, rows * scale)
  const kind = new Uint8Array(cols * rows)
  const depth = new Float32Array(cols * rows)
  const topCell = top / scale
  const heightCells = Math.max(1, glyphHeight / scale)
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      let coverage = 0
      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          coverage += data[((y * scale + sy) * cols * scale + x * scale + sx) * 4 + 3] ?? 0
        }
      }
      if (coverage / (scale * scale * 255) >= 0.5) {
        kind[y * cols + x] = 1
        depth[y * cols + x] = (y + 0.5 - topCell) / heightCells
      }
    }
  }
  for (let step = 1; step <= extrude; step += 1) {
    for (let y = rows - 1; y >= step; y -= 1) {
      for (let x = cols - 1; x >= step; x -= 1) {
        const index = y * cols + x
        if (kind[index] === 0 && kind[(y - step) * cols + x - step] === 1) {
          kind[index] = step + 1
        }
      }
    }
  }
  return { cols, depth, kind, rows }
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

const paint = ({
  raster,
  ink,
  extrude,
  image,
}: {
  raster: Raster
  ink: Rgba
  extrude: number
  image: ImageData
}) => {
  const { cols, rows, kind, depth } = raster
  const { data } = image
  const span = cols + rows * 0.7
  const [red, green, blue, alpha] = ink.map((value) => Math.round(clamp01(value) * 255))
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const index = y * cols + x
      const cell = kind[index] ?? 0
      let on = false
      if (cell === 1) {
        const glow = Math.max(0, 1 - Math.abs((x + y * 0.7) / span - STILL_SWEEP) / 0.06)
        const lit = y === 0 || kind[index - cols] !== 1
        const shade = lit ? 1 : 0.95 - 0.4 * (depth[index] ?? 0)
        on = isInked(x, y, shade + 0.45 * glow)
      } else if (cell > 1) {
        const tone = 0.22 - (0.12 * (cell - 2)) / Math.max(1, extrude)
        on = isInked(x, y, tone)
      }
      const offset = index * 4
      data[offset] = red ?? 0
      data[offset + 1] = green ?? 0
      data[offset + 2] = blue ?? 0
      data[offset + 3] = on ? (alpha ?? 255) : 0
    }
  }
}

const useWidth = (ref: { current: HTMLElement | null }) => {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.round(entry?.contentRect.width ?? 0))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return width
}

const useFontsReady = () => {
  const [ready, setReady] = useState(0)
  useEffect(() => {
    let live = true
    const wait = async () => {
      await document.fonts.ready
      if (live) {
        setReady((count) => count + 1)
      }
    }
    void wait()
    return () => {
      live = false
    }
  }, [])
  return ready
}

export const DitherCode = ({
  code,
  color,
  cell,
  extrude,
}: {
  code: string
  color: string
  cell: number
  extrude: number
}) => {
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const imageRef = useRef<ImageData | null>(null)
  const width = useWidth(rootRef)
  const [ready, setReady] = useState(false)
  const fonts = useFontsReady()
  const ink = useDitherColor(rootRef, color)
  const step = Math.max(1, width > 0 && width < 400 ? cell - 1 : cell)
  const cols = Math.max(24, Math.floor(width / step))
  const rows = Math.max(12, Math.round(cols * 0.4))

  useEffect(() => {
    const root = rootRef.current
    const canvas = canvasRef.current
    if (!root || !canvas || width === 0 || !ink) {
      return
    }
    const raster = rasterise({
      code,
      cols,
      extrude,
      font: getComputedStyle(root).fontFamily,
      rows,
    })
    const context = canvas.getContext("2d")
    if (!context || !raster) {
      return
    }
    if (imageRef.current?.width !== raster.cols || imageRef.current.height !== raster.rows) {
      imageRef.current = context.createImageData(raster.cols, raster.rows)
    }
    paint({ extrude, image: imageRef.current, ink, raster })
    context.putImageData(imageRef.current, 0, 0)
    setReady(true)
  }, [code, cols, rows, extrude, fonts, width, ink])

  return (
    <div ref={rootRef} aria-hidden="true" className="relative aspect-[2.5] w-full font-heading">
      {ready ? null : (
        <span
          className="absolute inset-0 flex items-center justify-center text-center font-heading text-[clamp(5rem,20vw,12rem)] leading-none font-bold"
          style={{ color: "var(--primary)" }}
        >
          {code}
        </span>
      )}
      <canvas
        ref={canvasRef}
        width={cols}
        height={rows}
        className="mx-auto block [image-rendering:pixelated]"
        style={{
          display: ready ? "block" : "none",
          aspectRatio: `${cols} / ${rows}`,
          maxWidth: "100%",
          width: cols * step,
        }}
      />
    </div>
  )
}

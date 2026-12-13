"use client"

import type { RefObject } from "react"
import { useEffect, useState } from "react"

import type { Rgba } from "@/lib/dither/tokens"
import { cssColor } from "@/lib/dither/tokens"

let probe: CanvasRenderingContext2D | null = null

const getProbe = () => {
  if (!probe) {
    const canvas = document.createElement("canvas")
    canvas.width = 1
    canvas.height = 1
    probe = canvas.getContext("2d", { willReadFrequently: true })
  }
  return probe
}

const resolveColor = (value: string, el?: Element | null): Rgba => {
  const host = el ?? document.documentElement
  const span = document.createElement("span")
  span.style.color = cssColor(value)
  span.style.display = "none"
  host.append(span)
  const { color } = getComputedStyle(span)
  span.remove()

  const context = getProbe()
  if (!context) {
    return [0, 0, 0, 1]
  }
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0, a = 0] = context.getImageData(0, 0, 1, 1).data
  return [r / 255, g / 255, b / 255, a / 255]
}

const themeListeners = new Set<() => void>()
let themeObserver: MutationObserver | null = null

/** Call `listener` whenever the class, style, or data-theme of `<html>` changes. */
export const subscribeToTheme = (listener: () => void): (() => void) => {
  themeListeners.add(listener)
  if (!themeObserver) {
    themeObserver = new MutationObserver(() => {
      for (const notify of themeListeners) {
        notify()
      }
    })
    themeObserver.observe(document.documentElement, {
      attributeFilter: ["class", "style", "data-theme"],
      attributes: true,
    })
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0) {
      themeObserver?.disconnect()
      themeObserver = null
    }
  }
}

/** Resolve a colour in the context of `el` and re-resolve it when the site theme changes. */
export function useDitherColor(el: RefObject<Element | null>, name: string): Rgba | null {
  const [color, setColor] = useState<Rgba | null>(null)

  useEffect(() => {
    const read = () => setColor(resolveColor(name, el.current))
    read()
    return subscribeToTheme(read)
  }, [el, name])

  return color
}

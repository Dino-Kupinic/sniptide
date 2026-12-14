export const ICONS = [
  "square",
  "outline",
  "half",
  "diagonal",
  "checker",
  "target",
  "bars",
  "barcode",
  "steps",
  "grid",
  "overlap",
  "corner",
] as const

export type CollectionIcon = (typeof ICONS)[number]

export const HUES = [
  "ink",
  "blue",
  "sky",
  "teal",
  "green",
  "amber",
  "orange",
  "red",
  "pink",
  "violet",
] as const

export type Hue = (typeof HUES)[number]

export const defaultHue = (existing: number): Hue => HUES[(existing + 1) % HUES.length] ?? "blue"

export interface Collection {
  slug: string
  name: string
  icon: CollectionIcon
  hue: Hue

  pasteCount: number

  updatedAt: number | null
}

export const MAX_COLLECTIONS = 50
export const MAX_NAME_LENGTH = 40

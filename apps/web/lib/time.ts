declare const millisecondsBrand: unique symbol
declare const secondsBrand: unique symbol

export type Milliseconds = number & { readonly [millisecondsBrand]: never }
export type Seconds = number & { readonly [secondsBrand]: never }

function milliseconds(value: number): Milliseconds {
  return value as Milliseconds
}

export function seconds(value: number): Seconds {
  return value as Seconds
}

export const MINUTE = milliseconds(60_000)
export const HOUR = milliseconds(60 * 60_000)
export const DAY = milliseconds(24 * 60 * 60_000)

export const HOUR_SECONDS = seconds(60 * 60)

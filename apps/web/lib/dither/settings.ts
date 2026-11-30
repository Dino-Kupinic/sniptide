// Shared by charts, meters and status artwork. One CSS pixel is the finest cell.
export const ditherSettings = { cell: 1 } as const

// The large status codes on the 404 and 500 pages use 3px cells so the digits stay legible.
export const codeDitherSettings = { cell: 3 } as const

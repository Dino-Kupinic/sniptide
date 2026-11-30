// 4x4 Bayer ordered dither thresholds in (0, 1).
const SIZE = 4

const bayer4Thresholds = (): Float32Array => {
  const thresholds = new Float32Array(SIZE * SIZE)
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      let rank = 0
      for (let bit = 1; bit < SIZE; bit *= 2) {
        const xBit = Math.floor(x / bit) % 2
        const yBit = Math.floor(y / bit) % 2
        rank = rank * 4 + 2 * ((xBit + yBit) % 2) + yBit
      }
      thresholds[y * SIZE + x] = (rank + 0.5) / (SIZE * SIZE)
    }
  }
  return thresholds
}

const BAYER_4 = bayer4Thresholds()

const wrap = (value: number) => ((Math.floor(value) % SIZE) + SIZE) % SIZE

/** Whether a cell is inked for a tone in [0, 1] under a 4x4 Bayer matrix. */
export const isInked = (x: number, y: number, tone: number) =>
  tone > (BAYER_4[wrap(y) * SIZE + wrap(x)] ?? 0)

import type { Adjust } from './types'

export const NEUTRAL: Adjust = {
  exposure: 0, brightness: 0, contrast: 0, saturation: 0,
  highlights: 0, shadows: 0, temperature: 0, tint: 0, sharpness: 0,
}
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Per-channel tone curve. Every slider is -100..100; ch is 0 red, 1 green, 2 blue. */
export function curve(x: number, ch: number, a: Adjust): number {
  const t = a.temperature / 100, n = a.tint / 100
  x *= Math.pow(2, ((a.exposure / 100) * 3) / 2.2)
  if (ch === 0) x *= 1 + t * 0.18 + n * 0.06
  else if (ch === 1) x *= 1 - n * 0.12
  else x *= 1 - t * 0.18 + n * 0.06
  x = clamp(x)
  x += (a.brightness / 100) * x * (1 - x)
  const s = 1 - x
  x += (a.shadows / 100) * 1.6 * x * s * s * s
  x += (a.highlights / 100) * 1.6 * x * x * x * (1 - x)
  const c = a.contrast / 100
  x = (x - 0.5) * (1 + c * (c > 0 ? 0.9 : 0.7)) + 0.5
  return clamp(x)
}

export const satOf = (a: Adjust) => 1 + a.saturation / 100

/** RGB cube, red fastest: the order shared by .cube files and WebGL 3D textures. */
export function buildLut(a: Adjust, n = 33): Float32Array {
  const out = new Float32Array(n * n * n * 3)
  const c = [0, 1, 2].map((ch) => Float32Array.from({ length: n }, (_, i) => curve(i / (n - 1), ch, a)))
  const s = satOf(a)
  let o = 0
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const R = c[0][r], G = c[1][g], B = c[2][b]
    const l = 0.2126 * R + 0.7152 * G + 0.0722 * B
    out[o++] = clamp(l + (R - l) * s)
    out[o++] = clamp(l + (G - l) * s)
    out[o++] = clamp(l + (B - l) * s)
  }
  return out
}

/** Applies the adjustment in place on interleaved 8-bit pixels. blur is the same image, softened. */
export function applyAdjust(px: Uint8Array, channels: number, a: Adjust, blur?: Uint8Array) {
  const L = [0, 1, 2].map((ch) => Float32Array.from({ length: 256 }, (_, i) => curve(i / 255, ch, a) * 255))
  const [lr, lg, lb] = L
  const s = satOf(a), k = sharpAmount(a)
  const put = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0)
  for (let i = 0; i < px.length; i += channels) {
    let r = px[i], g = px[i + 1], b = px[i + 2]
    if (blur) {
      r = put(r + k * (r - blur[i])); g = put(g + k * (g - blur[i + 1])); b = put(b + k * (b - blur[i + 2]))
    }
    const R = lr[r], G = lg[g], B = lb[b]
    const l = 0.2126 * R + 0.7152 * G + 0.0722 * B
    px[i] = put(l + (R - l) * s); px[i + 1] = put(l + (G - l) * s); px[i + 2] = put(l + (B - l) * s)
  }
}

/** >0 sharpens, <0 softens (down to fully blurred at -1). */
export const sharpAmount = (a: Adjust) => (a.sharpness >= 0 ? (a.sharpness / 100) * 1.8 : a.sharpness / 100)

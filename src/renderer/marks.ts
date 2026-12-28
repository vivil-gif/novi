/* Annotation marks, stored in 0..1 of the frame and drawn as SVG both on screen and for export. */
export type MarkType = 'pen' | 'marker' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text'
export interface Mark { id: number; type: MarkType; color: string; size: number; pts: [number, number][]; text?: string; font?: string; fill?: boolean; start?: number; end?: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (v: number) => v.toFixed(2)

/** size is in thousandths of the longer side, so marks look alike on any resolution. */
export const strokeOf = (m: Mark, w: number, h: number) => (m.size / 1000) * Math.max(w, h)
export const fontOf = (m: Mark, w: number, h: number) => strokeOf(m, w, h) * 5

export function drawMark(m: Mark, w: number, h: number): string {
  const s = strokeOf(m, w, h), p = m.pts.map(([x, y]) => [x * w, y * h] as const)
  const base = `stroke="${m.color}" stroke-width="${n(s)}" stroke-linecap="round" stroke-linejoin="round" fill="none"`
  const [a, b] = [p[0], p.at(-1)!]
  switch (m.type) {
    case 'pen': case 'marker': {
      let d = `M${n(a[0])} ${n(a[1])}`
      if (p.length < 3) d += `L${n(b[0] + 0.01)} ${n(b[1])}`
      else { for (let i = 1; i < p.length - 1; i++) d += `Q${n(p[i][0])} ${n(p[i][1])} ${n((p[i][0] + p[i + 1][0]) / 2)} ${n((p[i][1] + p[i + 1][1]) / 2)}`; d += `L${n(b[0])} ${n(b[1])}` }
      return m.type === 'pen' ? `<path d="${d}" ${base}/>` : `<path d="${d}" stroke="${m.color}" stroke-opacity=".42" stroke-width="${n(s * 4)}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
    }
    case 'line': return `<path d="M${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}" ${base}/>`
    case 'arrow': {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len, k = Math.min(len, s * 4.6), r = k * 0.62
      const bx = b[0] - ux * k, by = b[1] - uy * k
      return `<path d="M${n(a[0])} ${n(a[1])}L${n(bx)} ${n(by)}" ${base}/><path d="M${n(b[0])} ${n(b[1])}L${n(bx - uy * r)} ${n(by + ux * r)}L${n(bx + uy * r)} ${n(by - ux * r)}Z" fill="${m.color}" stroke="${m.color}" stroke-width="${n(s * 0.5)}" stroke-linejoin="round"/>`
    }
    case 'rect': case 'ellipse': {
      const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), W = Math.abs(a[0] - b[0]), H = Math.abs(a[1] - b[1]), st = m.fill ? `fill="${m.color}"` : base
      return m.type === 'rect' ? `<rect x="${n(x)}" y="${n(y)}" width="${n(W)}" height="${n(H)}" rx="${n(Math.min(s, W / 2, H / 2))}" ${st}/>` : `<ellipse cx="${n(x + W / 2)}" cy="${n(y + H / 2)}" rx="${n(W / 2)}" ry="${n(H / 2)}" ${st}/>`
    }
    case 'text': {
      const fs = fontOf(m, w, h), lines = (m.text || ' ').split('\n')
      const light = parseInt(m.color.slice(1, 3), 16) * 0.3 + parseInt(m.color.slice(3, 5), 16) * 0.59 + parseInt(m.color.slice(5, 7), 16) * 0.11 > 140
      return `<text font-family="${esc(m.font ?? 'Segoe UI')}" font-weight="700" font-size="${n(fs)}" fill="${m.color}" stroke="${light ? '#000' : '#fff'}" stroke-opacity=".55" stroke-width="${n(fs * 0.07)}" paint-order="stroke" stroke-linejoin="round" xml:space="preserve">${lines.map((l, i) => `<tspan x="${n(a[0])}" y="${n(a[1] + fs * (0.95 + i * 1.2))}">${esc(l) || ' '}</tspan>`).join('')}</text>`
    }
  }
}

/** Bounds in pixels, for selecting and moving. */
export function boundsOf(m: Mark, w: number, h: number) {
  if (m.type === 'text') {
    const fs = fontOf(m, w, h), c = document.createElement('canvas').getContext('2d')!, lines = (m.text || ' ').split('\n')
    c.font = `700 ${fs}px "${m.font ?? 'Segoe UI'}"`
    return { x: m.pts[0][0] * w, y: m.pts[0][1] * h, w: Math.max(fs * 0.4, ...lines.map((l) => c.measureText(l).width)), h: fs * 1.2 * lines.length }
  }
  const s = strokeOf(m, w, h) * (m.type === 'marker' ? 2 : 0.5) + 2, xs = m.pts.map((p) => p[0] * w), ys = m.pts.map((p) => p[1] * h)
  const x = Math.min(...xs) - s, y = Math.min(...ys) - s
  return { x, y, w: Math.max(...xs) + s - x, h: Math.max(...ys) + s - y }
}

export async function rasterize(marks: Mark[], w: number, h: number): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${marks.map((m) => drawMark(m, w, h)).join('')}</svg>`
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image(); img.src = url; await img.decode()
    const c = new OffscreenCanvas(w, h), x = c.getContext('2d')
    if (!x) throw new Error('This picture is too large to draw on. Resize it first.')
    x.drawImage(img, 0, 0, w, h)
    return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
  } finally { URL.revokeObjectURL(url) }
}

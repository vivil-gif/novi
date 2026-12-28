export interface Wedge { path: string; mid: number; cx: number; cy: number }
const rad = (d: number) => (d * Math.PI) / 180
const pt = (r: number, a: number) => [r * Math.sin(a), -r * Math.cos(a)] as const // angles run clockwise from the top
const f = (n: number) => n.toFixed(2)

/**
 * An annular sector with rounded corners whose straight sides stay parallel to its neighbours', so the
 * charcoal gap has the same width from hub to rim. Each corner is a circle tangent to a side and an arc.
 */
export function wedge(startDeg: number, endDeg: number, r0: number, r1: number, gap: number, outer: number, inner: number): Wedge {
  const a0 = rad(startDeg), a1 = rad(endDeg), g = gap / 2, half = (a1 - a0) / 2
  const s = Math.min(1, Math.sin(Math.min(half, Math.PI / 2)))
  // Largest corners that still fit between the two sides.
  const ro = Math.min(outer, (r1 * s - g) / (1 + s), (r1 - r0) / 2 - 1)
  const ri = Math.max(0.5, Math.min(inner, s < 0.999 ? (r0 * s - g) / (1 - s) : inner, (r1 - r0) / 2 - 1))
  const ao = Math.asin((g + ro) / (r1 - ro)), ai = Math.asin((g + ri) / (r0 + ri))
  const lo = Math.sqrt((r1 - ro) ** 2 - (g + ro) ** 2), li = Math.sqrt((r0 + ri) ** 2 - (g + ri) ** 2)
  // A point on a side: `along` the radial line, pushed off it by half the gap.
  const side = (along: number, a: number, dir: 1 | -1) => { const [x, y] = pt(along, a), [nx, ny] = pt(g * dir, a + Math.PI / 2); return [x + nx, y + ny] }
  const p = (xy: readonly number[]) => `${f(xy[0])} ${f(xy[1])}`
  const big = (x: number) => (x > Math.PI ? 1 : 0)
  const span = a1 - a0
  const path = [
    `M${p(side(li, a0, 1))}`, `L${p(side(lo, a0, 1))}`,
    `A${f(ro)} ${f(ro)} 0 0 1 ${p(pt(r1, a0 + ao))}`, `A${r1} ${r1} 0 ${big(span - 2 * ao)} 1 ${p(pt(r1, a1 - ao))}`,
    `A${f(ro)} ${f(ro)} 0 0 1 ${p(side(lo, a1, -1))}`, `L${p(side(li, a1, -1))}`,
    `A${f(ri)} ${f(ri)} 0 0 1 ${p(pt(r0, a1 - ai))}`, `A${r0} ${r0} 0 ${big(span - 2 * ai)} 0 ${p(pt(r0, a0 + ai))}`,
    `A${f(ri)} ${f(ri)} 0 0 1 ${p(side(li, a0, 1))}`, 'Z',
  ].join('')
  const mid = (a0 + a1) / 2
  const [cx, cy] = pt(r0 + (r1 - r0) * (endDeg - startDeg < 32 ? 0.6 : 0.54), mid)
  return { path, mid, cx, cy }
}

/** The first wedge is centred at twelve o'clock, as in the reference. */
export const ring = (n: number, r0: number, r1: number, gap: number, outer = 24, inner = 11) =>
  Array.from({ length: n }, (_, i) => wedge((i - 0.5) * (360 / n), (i + 0.5) * (360 / n), r0, r1, gap, outer, inner))

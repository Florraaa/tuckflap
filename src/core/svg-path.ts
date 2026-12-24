import type { Pt } from './types'

/** SVG path data to lines (2 points) and cubic curves (4 points), in path units. */
export function parsePath(d: string): Pt[][] {
  const out: Pt[][] = []
  let cur: Pt = [0, 0], start: Pt = [0, 0], ctrl: Pt | null = null, prev = ''
  const line = (q: Pt) => { out.push([cur, q]); cur = q }
  const cubic = (a: Pt, b: Pt, q: Pt) => { out.push([cur, a, b, q]); cur = q }
  const quad = (c: Pt, q: Pt) => { const m = (e: Pt): Pt => [e[0] + ((c[0] - e[0]) * 2) / 3, e[1] + ((c[1] - e[1]) * 2) / 3]; cubic(m(cur), m(q), q) }
  const size: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
  for (const [, letter, body] of d.matchAll(/([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi)) {
    let cmd = letter.toUpperCase()
    const rel = letter !== cmd
    // Arc flags may be packed without separators ("a5 5 0 015 5")
    const nums = cmd === 'A'
      ? [...body.matchAll(/([-+.\deE]+?)[\s,]+([-+.\deE]+?)[\s,]+([-+.\deE]+?)[\s,]+([01])[\s,]*([01])[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)[\s,]*/gi)].flatMap(m => m.slice(1).map(Number))
      : (body.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    if (cmd === 'Z') { if (cur[0] !== start[0] || cur[1] !== start[1]) line(start); cur = start; prev = 'Z'; continue }
    for (let i = 0; i + size[cmd] <= nums.length; i += size[cmd]) {
      const n = nums.slice(i, i + size[cmd]), [ox, oy] = rel ? cur : [0, 0], at = (k: number): Pt => [n[k] + ox, n[k + 1] + oy]
      const mirror = (set: string): Pt => (ctrl && set.includes(prev) ? [2 * cur[0] - ctrl[0], 2 * cur[1] - ctrl[1]] : cur)
      let c: Pt | null = null
      if (cmd === 'M') { cur = start = at(0); cmd = 'L'; prev = 'M'; ctrl = null; continue }
      if (cmd === 'L') line(at(0))
      if (cmd === 'H') line([n[0] + ox, cur[1]])
      if (cmd === 'V') line([cur[0], n[0] + oy])
      if (cmd === 'C') { c = at(2); cubic(at(0), c, at(4)) }
      if (cmd === 'S') { const a = mirror('CS'); c = at(0); cubic(a, c, at(2)) }
      if (cmd === 'Q') { c = at(0); quad(c, at(2)) }
      if (cmd === 'T') { c = mirror('QT'); quad(c, at(0)) }
      if (cmd === 'A') { const from = cur, to = at(5); for (const p of arc(from, n[0], n[1], n[2], n[3], n[4], to)) p.length === 1 ? line(p[0]) : cubic(p[0], p[1], p[2]) }
      ctrl = c; prev = cmd
    }
  }
  return out
}

/** Endpoint arc to cubics (SVG 1.1 appendix F.6). */
function arc(p: Pt, rx: number, ry: number, deg: number, large: number, sweep: number, q: Pt): Pt[][] {
  rx = Math.abs(rx); ry = Math.abs(ry)
  if (!rx || !ry) return [[q]]
  const f = (deg * Math.PI) / 180, co = Math.cos(f), si = Math.sin(f), dx = (p[0] - q[0]) / 2, dy = (p[1] - q[1]) / 2
  const x = co * dx + si * dy, y = -si * dx + co * dy, grow = Math.sqrt(Math.max(1, (x * x) / (rx * rx) + (y * y) / (ry * ry)))
  rx *= grow; ry *= grow
  const den = rx * rx * y * y + ry * ry * x * x
  if (!den) return []
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den)), cx = (k * rx * y) / ry, cy = (-k * ry * x) / rx
  const a0 = Math.atan2((y - cy) / ry, (x - cx) / rx), a1 = Math.atan2((-y - cy) / ry, (-x - cx) / rx)
  let sweepBy = a1 - a0
  if (sweep && sweepBy < 0) sweepBy += 2 * Math.PI
  if (!sweep && sweepBy > 0) sweepBy -= 2 * Math.PI
  const parts = Math.ceil(Math.abs(sweepBy) / (Math.PI / 2) - 1e-9), da = sweepBy / parts, h = (4 / 3) * Math.tan(da / 4)
  const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
  const at = (u: number, v: number): Pt => { const X = rx * u + cx, Y = ry * v + cy; return [co * X - si * Y + mid[0], si * X + co * Y + mid[1]] }
  return Array.from({ length: parts }, (_, i) => {
    const a = a0 + i * da, b = a + da
    return [at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), i === parts - 1 ? q : at(Math.cos(b), Math.sin(b))]
  })
}

import { emptyDoc, newId, type Doc, type Kind, type Pt, type V3 } from './types'

export interface Spec { block: V3; board: number; clearance: number; insert: number; material?: string }
type Fold = { step?: number; angle?: number; kind?: Kind }

/** Collects lines. Folds overwrite cuts where they coincide, so outlines can be drawn closed. */
class Draft {
  doc: Doc
  constructor(s: Spec) { this.doc = { ...emptyDoc(), block: s.block, board: s.board, ...(s.material && { material: s.material }) } }
  cut(...ps: Pt[]) { for (let i = 1; i < ps.length; i++) if (ps[i][0] !== ps[i - 1][0] || ps[i][1] !== ps[i - 1][1]) this.doc.segs.push({ id: newId(), kind: 'cut', p: ps[i - 1], q: ps[i] }); return this }
  shape(...ps: Pt[]) { return this.cut(...ps, ps[0]) }
  rect(x0: number, y0: number, x1: number, y1: number) { return this.shape([x0, y0], [x1, y0], [x1, y1], [x0, y1]) }
  fold(p: Pt, q: Pt, f: Fold = {}) { this.doc.segs.push({ id: newId(), kind: f.kind ?? 'valley', p, q, ...(f.angle && { angle: f.angle }), ...(f.step && { step: f.step }) }); return this }
  base(at: Pt, more: { pos?: V3; rot?: V3; via?: 'x' | 'y' | 'z' } = {}) { this.doc.marks.push({ id: newId(), type: 'base', at, ...more }); return this }
  glue(at: Pt) { this.doc.marks.push({ id: newId(), type: 'glue', at }); return this }
}

/** Open tray. Corner tabs glue inside the front and back walls. Returns its crease-to-crease size. */
function trayAt(d: Draft, ox: number, oy: number, inX: number, inY: number, wall: number, base: Parameters<Draft['base']>[1] = {}, kind: Kind = 'valley') {
  const t = d.doc.board, X = inX + t, Y = inY + 3 * t, tab = Math.min(18, wall * 0.9, X * 0.4), in_ = Math.min(tab, wall) * 0.2
  const at = (x: number, y: number): Pt => [ox + x, oy + y]
  d.cut(at(0, 0), at(0, -wall), at(X, -wall), at(X, 0)).cut(at(0, Y), at(0, Y + wall), at(X, Y + wall), at(X, Y))
  d.fold(at(0, 0), at(X, 0), { step: 3, kind }).fold(at(0, Y), at(X, Y), { step: 3, kind })
  const clear = t / 2 + 0.3
  for (const [x, s] of [[0, -1], [X, 1]]) {
    d.cut(at(x, 0), at(x, t), at(x + s * clear, t)).cut(at(x, Y), at(x, Y - t), at(x + s * clear, Y - t)).cut(at(x + s * wall, t), at(x + s * wall, Y - t))
    d.fold(at(x, t), at(x, Y - t), { step: 2, kind })
    for (const [y, o] of [[t, -1], [Y - t, 1]]) {
      d.fold(at(x + s * clear, y), at(x + s * wall, y), { step: 1, kind })
      d.cut(at(x + s * clear, y), at(x + s * (clear + in_), y + o * tab), at(x + s * (wall - in_), y + o * tab), at(x + s * wall, y))
      d.glue(at(x + (s * (clear + wall)) / 2, y + (o * tab) / 2))
    }
  }
  d.base(at(X / 2, Y / 2), base)
  return { X, Y }
}

function tray(s: Spec) {
  const d = new Draft(s), c = 2 * s.clearance
  trayAt(d, 0, 0, s.block[0] + c, s.block[1] + c, s.block[2] + s.clearance + s.board / 2)
  return d.doc
}

function lidBox(s: Spec) {
  const d = new Draft(s), t = s.board, c = 2 * s.clearance, m = s.insert && 2 * Math.max(s.insert, t + 5), gap = 15 // a narrower insert would have no rim left around its window
  const inX = s.block[0] + c + m, inY = s.block[1] + c + m, wall = s.block[2] + s.clearance + t / 2
  const base = trayAt(d, 0, 0, inX, inY, wall)
  let x = base.X + 2 * wall + gap
  if (m) {
    // Platform: legs fold down (mountain), the block drops through the window
    const h0 = s.block[2], leg = Math.max(0.5, Math.min(Math.max(8, h0 * 0.5), h0 + s.clearance - t / 2)), X = inX - 1 - t, Y = inY - 1 - t, w = s.block[0] + c, h = s.block[1] + c
    const ox = x - wall + leg, at = (px: number, py: number): Pt => [ox + px, base.Y / 2 - Y / 2 + py]
    d.shape(at(0, 0), at(0, -leg), at(X, -leg), at(X, 0), at(X, t), at(X + leg, t), at(X + leg, Y - t), at(X, Y - t), at(X, Y), at(X, Y + leg), at(0, Y + leg), at(0, Y), at(0, Y - t), at(-leg, Y - t), at(-leg, t), at(0, t))
    d.fold(at(0, 0), at(X, 0), { step: 3, kind: 'mountain' }).fold(at(0, Y), at(X, Y), { step: 3, kind: 'mountain' })
    d.fold(at(0, t), at(0, Y - t), { step: 2, kind: 'mountain' }).fold(at(X, t), at(X, Y - t), { step: 2, kind: 'mountain' })
    const [ax, ay] = at((X - w) / 2, (Y - h) / 2)
    d.rect(ax, ay, ax + w, ay + h)
    d.base(at((X - w) / 4, Y / 2), { pos: [0, 0, t / 2 + leg] })
    x = ox + X + leg + gap + wall
  }
  const lidWall = Math.min(wall, Math.max(15, wall * 0.6))
  // The lid slips over the base with 0.5 mm to spare on each side
  trayAt(d, x - wall + lidWall, -1.5 * t - 0.5, inX + 2 * t + 1, base.Y + t + 1, lidWall, { pos: [0, 0, wall + t / 2], rot: [180, 0, 0] })
  return d.doc
}

/** Wrap-around tube, open at both y ends. Base panel in the middle, glue flap under the top panel. */
function tube(d: Draft, ox: number, oy: number, inX: number, inZ: number, len: number, base: Parameters<Draft['base']>[1] = {}) {
  const t = d.doc.board, X = inX + t, Z = inZ + 2 * t, flap = Math.min(15, X * 0.4), x = [-(Z - t) - flap, -(Z - t), 0, X, X + Z, X + Z + X + t / 2]
  const at = (px: number, py: number): Pt => [ox + px, oy + py]
  d.cut(at(x[1], 0), at(x[5], 0), at(x[5], len), at(x[1], len))
  const slant = Math.min(3, len / 4)
  d.cut(at(x[1], 0), at(x[0], slant), at(x[0], len - slant), at(x[1], len))
  d.fold(at(x[1], 0), at(x[1], len), { step: 1 }).fold(at(x[2], 0), at(x[2], len), { step: 2 }).fold(at(x[3], 0), at(x[3], len), { step: 2 }).fold(at(x[4], 0), at(x[4], len), { step: 3 })
  d.base(at(X / 2, len / 2), base).glue(at((x[0] + x[1]) / 2, len / 2))
  return { X, Z, x }
}

function sleeve(s: Spec) {
  const d = new Draft(s), c = 2 * s.clearance
  tube(d, 0, 0, s.block[0] + c, s.block[2] + c, s.block[1])
  return d.doc
}

function trayAndSleeve(s: Spec) {
  const d = new Draft(s), t = s.board, c = 2 * s.clearance, wall = s.block[2] + s.clearance + t / 2, slip = 0.5
  const a = trayAt(d, 0, 0, s.block[0] + c, s.block[1] + c, wall)
  const inX = a.X + t + 2 * slip, inZ = wall + t / 2 + 2 * slip, left = inZ + t + Math.min(15, (inX + t) * 0.4)
  tube(d, a.X + wall + 15 + left, -t / 2, inX, inZ, a.Y + t, { pos: [0, 0, -t - slip], via: 'y' })
  return d.doc
}

/** Tuck-end carton lying on its back: both ends close with a lid, a tuck and two dust flaps. */
function tuckEnd(s: Spec, reverse: boolean) {
  const d = new Draft(s), t = s.board, c = 2 * s.clearance, X = s.block[0] + c + t, Z = s.block[2] + c + (reverse ? 3 : 2) * t, P = s.block[1] + c + 3 * t
  const flap = Math.min(15, X * 0.4), tuck = Math.min(18, Math.max(8, Z * 0.6), P * 0.3)
  const x0 = -(Z - t), x1 = X + Z, x2 = x1 + X + t / 2
  const dust = Math.min(X * 0.45, Math.max(10, Z * 0.8)), lo = 1.5 * t + 0.3
  // Glue flap, kept clear of the tucks; its slanted ends shrink before they can meet
  const slant = Math.min(3, (P - 2 * tuck - 2) * 0.25)
  d.cut([x0, t], [x0, tuck + 1], [x0 - flap, tuck + 1 + slant], [x0 - flap, P - tuck - 1 - slant], [x0, P - tuck - 1], [x0, P - t]).fold([x0, tuck + 1], [x0, P - tuck - 1], { step: 1 }).glue([x0 - flap / 2, P / 2])
  d.fold([0, t], [0, P - t], { step: 2 }).fold([X, t], [X, P - t], { step: 2 }).fold([x1, t], [x1, P - t], { step: 3 })
  d.cut([x2, -t / 2], [x2, reverse ? P : P + t / 2])
  for (const [end, o] of [[0, -1], [P, 1]] as const) {
    const onBase = !reverse || end === 0, y = (v: number) => end + o * v
    // Dust flaps on the side panels
    for (const [a, b] of [[x0 + lo - t, -lo], [X + lo, x1 - lo]]) {
      const inset = Math.min(3, (b - a) * 0.15)
      d.fold([a, y(-t)], [b, y(-t)], { step: 4 }).cut([a, y(-t)], [a + inset, y(dust - t)], [b - inset, y(dust - t)], [b, y(-t)])
    }
    d.cut([x0, y(-t)], [x0 + lo - t, y(-t)]).cut([-lo, y(-t)], [0, y(-t)]).cut([X, y(-t)], [X + lo, y(-t)]).cut([x1 - lo, y(-t)], [x1, y(-t)])
    const lid = (a: number) => {
      const L = Z - t, b = a + X, r = Math.min(4, tuck * 0.4), k = t / 2 + 0.5
      d.cut([a, y(-t)], [a, y(L)], [a + k, y(L)], [a + k, y(L + tuck - r)], [a + k + r, y(L + tuck)], [b - k - r, y(L + tuck)], [b - k, y(L + tuck - r)], [b - k, y(L)], [b, y(L)], [b, end])
      d.fold([a, end], [b, end], { step: 6 }).fold([a + k, y(L)], [b - k, y(L)], { step: 5 })
    }
    if (onBase) { lid(0); d.cut([X, end], [X, y(-t)]).cut([x1, y(-t)], [x1, y(t / 2)], [x2, y(t / 2)]) } else { lid(x1); d.cut([x1 + X, end], [x2, end]); d.cut([0, y(-t)], [0, y(t / 2)], [X, y(t / 2)], [X, y(-t)]) }
  }
  d.base([X / 2, P / 2])
  if (reverse) d.doc.blockPos = [0, -t / 4, t] // the block rests on the tuck that slides in over the base, midway between front and back
  return d.doc
}

/** One-piece mailer: rolled double side walls locked into the base, lid tucks behind the front. */
function mailer(s: Spec) {
  const d = new Draft(s), t = s.board, c = 2 * s.clearance, X = s.block[0] + c + 5 * t, Y = s.block[1] + c + 2 * t, H = s.block[2] + c, e = 0.3
  const hf = H, hb = H + t, tab = Math.min(Y * 0.4, Math.max(12, H * 0.9)), lo = t / 2 + e, hi = H - t / 2 - e
  const wall = (y0: number, o: number, h: number) => {
    const y = (v: number) => y0 + o * v
    d.fold([t, y0], [X - t, y0], { step: 2 }).cut([0, y0], [t, y0], [t, y(lo)]).cut([X, y0], [X - t, y0], [X - t, y(lo)]).cut([t, y(hi)], [t, y(h)]).cut([X - t, y(hi)], [X - t, y(h)])
    for (const [x, s] of [[t, -1], [X - t, 1]]) d.fold([x, y(lo)], [x, y(hi)], { step: 1 }).cut([x, y(lo)], [x + s * tab, y(lo + (hi - lo) * 0.12)], [x + s * tab, y(lo + (hi - lo) * 0.88)], [x, y(hi)])
  }
  wall(0, -1, hf); d.cut([t, -hf], [X - t, -hf])
  wall(Y, 1, hb)
  const a = t / 2 + e, b = Y - a, foot = Math.min(20, (b - a) * 0.25), feet = [a + (b - a) * 0.25, a + (b - a) * 0.75]
  for (const [x0, o] of [[0, -1], [X, 1]]) {
    const x = (v: number) => x0 + o * v, inner = H + 2 * t, end = inner + H - t / 2 - 0.1, tip = end + t
    d.cut([x0, 0], [x(H), 0], [x(H), a], [x(end), a]).cut([x0, Y], [x(H), Y], [x(H), b], [x(end), b])
    d.fold([x0, 0], [x0, Y], { step: 3 }).fold([x(H), a], [x(H), b], { step: 4 }).fold([x(inner), a], [x(inner), b], { step: 4 })
    let y = a
    for (const f of feet) {
      d.cut([x(end), y], [x(end), f - foot / 2], [x(tip), f - foot / 2], [x(tip), f + foot / 2], [x(end), f + foot / 2]); y = f + foot / 2
      const s0 = x(-1.5 * t - e / 2), s1 = x(-2.5 * t - e / 2)
      d.rect(Math.min(s0, s1), f - foot / 2 - 0.5, Math.max(s0, s1), f + foot / 2 + 0.5)
    }
    d.cut([x(end), y], [x(end), b])
  }
  // Lid and its front tuck
  const y1 = Y + hb, y2 = y1 + Y - t, k = 2.5 * t + 0.5, drop = Math.max(6, H * 0.7), r = Math.min(4, drop * 0.4)
  d.cut([t, y1], [0, y1], [0, y2], [k, y2], [k, y2 + drop - r], [k + r, y2 + drop], [X - k - r, y2 + drop], [X - k, y2 + drop - r], [X - k, y2], [X, y2], [X, y1], [X - t, y1])
  d.fold([t, y1], [X - t, y1], { step: 6 }).fold([k, y2], [X - k, y2], { step: 5 })
  d.base([X / 2, Y / 2])
  d.doc.blockPos = [0, t / 2, 0]
  return d.doc
}

export const TEMPLATES: { id: string; name: string; note: string; usesInsert?: boolean; make: (s: Spec) => Doc }[] = [
  { id: 'mailer', name: 'Mailer', note: 'One piece, no glue. Rolled side walls, tuck front.', make: mailer },
  { id: 'lidbox', name: 'Base and lid', note: 'Two glued trays, with an optional insert.', usesInsert: true, make: lidBox },
  { id: 'traysleeve', name: 'Tray and sleeve', note: 'Tray slides into an open sleeve.', make: trayAndSleeve },
  { id: 'rte', name: 'Tuck carton, reverse', note: 'Lids open from opposite faces.', make: s => tuckEnd(s, true) },
  { id: 'ste', name: 'Tuck carton, straight', note: 'Both lids hinge from the back.', make: s => tuckEnd(s, false) },
  { id: 'tray', name: 'Tray', note: 'Open tray with glued corners.', make: tray },
  { id: 'sleeve', name: 'Sleeve', note: 'Open wrap-around band.', make: sleeve },
]

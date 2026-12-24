import { outlines } from './layers'
import { crossing, faceAt, inLoop, project, type Sheet } from './sheet'
import { bounds, dist, flatten, isBoard, lerp, newId, type Doc, type Kind, type Mark, type Pt, type Seg } from './types'

const seg = (kind: Kind, p: Pt, q: Pt, c?: [Pt, Pt]): Seg => ({ id: newId(), kind, p, q, ...(c && { c }) })

/** Rectangle around a centre, with optional round corners (r = half the short side gives a pill or a circle). */
export function plate(kind: Kind, [x, y]: Pt, w: number, h: number, r = 0): Seg[] {
  r = Math.min(r, w / 2, h / 2)
  const X = w / 2, Y = h / 2, k = r * (1 - 0.5522847), at = (a: number, b: number): Pt => [x + a, y + b]
  const side = (p: Pt, q: Pt) => (dist(p, q) > 0.001 ? [seg(kind, p, q)] : [])
  if (r < 0.01) return [at(-X, -Y), at(X, -Y), at(X, Y), at(-X, Y)].flatMap((p, i, a) => side(p, a[(i + 1) % 4]))
  return [
    ...side(at(-X + r, -Y), at(X - r, -Y)), seg(kind, at(X - r, -Y), at(X, -Y + r), [at(X - k, -Y), at(X, -Y + k)]),
    ...side(at(X, -Y + r), at(X, Y - r)), seg(kind, at(X, Y - r), at(X - r, Y), [at(X, Y - k), at(X - k, Y)]),
    ...side(at(X - r, Y), at(-X + r, Y)), seg(kind, at(-X + r, Y), at(-X, Y - r), [at(-X + k, Y), at(-X, Y - k)]),
    ...side(at(-X, Y - r), at(-X, -Y + r)), seg(kind, at(-X, -Y + r), at(-X + r, -Y), [at(-X, -Y + k), at(-X + k, -Y)]),
  ]
}

/** Where other lines cross this one, as positions 0..1 along it. */
function cuts(s: Seg, others: Seg[]): number[] {
  const f = flatten(s, 0.005), n = f.length - 1
  return others.flatMap(o => { const g = flatten(o, 0.005); return g.slice(1).flatMap((q, j) => f.slice(1).flatMap((p, i) => { const x = crossing(f[i], p, g[j], q); return x ? [(i + x[0]) / n] : [] })) })
}
function pieces(s: Seg, at: number[]): Seg[] {
  const len = dist(s.p, s.q) || 1, stops = [0, ...at.sort((a, b) => a - b), 1].filter((t, i, a) => !i || (t - a[i - 1]) * len > 0.02)
  stops[stops.length - 1] = 1
  let rest = s, from = 0
  const out: Seg[] = []
  for (const t of stops.slice(1)) {
    const k = (t - from) / (1 - from)
    if (t >= 1) { out.push({ ...rest, id: out.length ? newId() : s.id }); break }
    if (!rest.c) { const m = lerp(rest.p, rest.q, k); out.push({ ...rest, id: out.length ? newId() : s.id, q: m }); rest = { ...rest, p: m } }
    else { // de Casteljau
      const [a, b, c, d] = [rest.p, ...rest.c, rest.q], ab = lerp(a, b, k), bc = lerp(b, c, k), cd = lerp(c, d, k), abc = lerp(ab, bc, k), bcd = lerp(bc, cd, k), m = lerp(abc, bcd, k)
      out.push({ ...rest, id: out.length ? newId() : s.id, c: [ab, abc], q: m }); rest = { ...rest, p: m, c: [bcd, cd] }
    }
    from = t
  }
  return out
}
const middle = (s: Seg): Pt => { const f = flatten(s, 0.005), i = Math.floor((f.length - 1) / 2); return s.c ? lerp(f[i], f[i + 1], 0.5) : lerp(s.p, s.q, 0.5) }

/** Cut a closed shape out of the board. Edges and folds that run through it are trimmed; it may overlap an outside edge. */
export function punch(segs: Seg[], sheet: Sheet, shape: Seg[]): Seg[] {
  const loop = shape.flatMap(s => flatten(s, 0.005).slice(0, -1)), board = segs.filter(s => isBoard(s.kind))
  const kept = segs.flatMap(s => { if (!isBoard(s.kind)) return [s]; const at = cuts(s, shape); return at.length || inLoop(middle(s), loop) ? pieces(s, at).filter(p => !inLoop(middle(p), loop)) : [s] })
  return [...kept, ...shape.flatMap(s => pieces(s, cuts(s, board.filter(b => b.kind === 'cut'))).filter(p => faceAt(sheet, middle(p))))]
}

/** Labels that a new hole would swallow move just outside it, still on their own panel: a BASE left in the waste would make it a part. */
export function clearOfHoles(marks: Mark[], sheet: Sheet, holes: Seg[][]): Mark[] {
  const loops = holes.map(h => h.flatMap(s => flatten(s).slice(0, -1)))
  return marks.map(m => {
    const f = m.type === 'add' || m.type === 'peel' || !loops.some(l => inLoop(m.at, l)) ? undefined : faceAt(sheet, m.at)
    if (!f) return m
    for (const d of [4, 1, 0.3]) {
      const spots = loops.flatMap(l => l.flatMap((p, i) => { const q = l[(i + 1) % l.length], len = dist(p, q) || 1, n: Pt = [(-(q[1] - p[1]) / len) * d, ((q[0] - p[0]) / len) * d], steps = Math.ceil(len / 2); return Array.from({ length: steps }, (_, k) => lerp(p, q, (k + 0.5) / steps)).flatMap((c): Pt[] => [[c[0] + n[0], c[1] + n[1]], [c[0] - n[0], c[1] - n[1]]]) }))
      const at = spots.filter(p => faceAt(sheet, p) === f && !loops.some(l => inLoop(p, l))).sort((a, b) => dist(a, m.at) - dist(b, m.at))[0]
      if (at) return { ...m, at }
    }
    return m
  })
}

/** Move every side of a closed outline inwards. */
export function inset(loop: Pt[], d: number): Pt[] {
  const l = loop.filter((p, i) => { const a = loop[(i - 1 + loop.length) % loop.length], b = loop[(i + 1) % loop.length]; return dist(p, b) > 0.01 && project(p, a, b)[1] > 0.005 })
  const ccw = l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) > 0 ? 1 : -1
  const sides = l.map((p, i) => { const q = l[(i + 1) % l.length], n = dist(p, q), o: Pt = [(-(q[1] - p[1]) / n) * d * ccw, ((q[0] - p[0]) / n) * d * ccw]; return { p: [p[0] + o[0], p[1] + o[1]] as Pt, v: [q[0] - p[0], q[1] - p[1]] as Pt } })
  return sides.map((b, i) => { const a = sides[(i - 1 + sides.length) % sides.length], den = a.v[0] * b.v[1] - a.v[1] * b.v[0], t = ((b.p[0] - a.p[0]) * b.v[1] - (b.p[1] - a.p[1]) * b.v[0]) / den; return [a.p[0] + a.v[0] * t, a.p[1] + a.v[1] * t] })
}
export const polygon = (kind: Kind, loop: Pt[]): Seg[] => loop.map((p, i) => seg(kind, p, loop[(i + 1) % loop.length]))

/** Nearest cut edge to a point, for things that belong on an edge. */
export function nearestEdge(segs: Seg[], p: Pt, reach: number): { at: Pt; along: number } | null {
  let best: { at: Pt; along: number } | null = null, d = reach
  for (const s of segs) if (s.kind === 'cut' && !s.c) { const [t, e] = project(p, s.p, s.q); if (e < d) { d = e; best = { at: lerp(s.p, s.q, t), along: Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0]) } } }
  return best
}

// ---- The palette ----

export interface Item {
  id: string; group: 'Stick on' | 'Take away'; name: string; hint: string; w: number; h: number; round?: number | 'full'
  /** Lands on the nearest edge and lines up with it */
  edge?: boolean
  add?: { material?: string; t?: number; side: 'inside' | 'outside' }
}
export const ITEMS: Item[] = [
  { id: 'strip', group: 'Stick on', name: 'Reinforcing strip', hint: 'Extra board glued on, same material as the part unless you change it', w: 60, h: 12, add: { side: 'inside' } },
  { id: 'foam', group: 'Stick on', name: 'Foam pad', hint: 'Cushion between block and wall', w: 40, h: 40, add: { material: 'Foam', t: 5, side: 'inside' } },
  { id: 'dstape', group: 'Stick on', name: 'Double-sided tape', hint: 'Closing or mounting strip', w: 60, h: 8, add: { material: 'Double-sided tape', side: 'inside' } },
  { id: 'sticker', group: 'Stick on', name: 'Sticker or paper', hint: 'Thin sheet; may run over folds', w: 50, h: 30, round: 2, add: { material: 'Sticker', side: 'outside' } },
  { id: 'seal', group: 'Stick on', name: 'Seal over an edge', hint: 'Half on the panel, half folded over its edge after closing', w: 20, h: 40, edge: true, add: { material: 'Sticker', side: 'outside' } },
  { id: 'film', group: 'Stick on', name: 'Clear film', hint: 'Behind a window', w: 60, h: 40, add: { material: 'Clear film', side: 'inside' } },
  { id: 'ribbon', group: 'Stick on', name: 'Ribbon', hint: 'Pull tab or lift strap', w: 80, h: 10, add: { material: 'Ribbon', side: 'inside' } },
  { id: 'magnet', group: 'Stick on', name: 'Magnet', hint: 'Round closure magnet', w: 10, h: 10, round: 'full', add: { material: 'Magnet', side: 'inside' } },
  { id: 'item', group: 'Stick on', name: 'Packed item', hint: 'Something else in the box, such as a cable or a manual. Its thickness is its height', w: 40, h: 30, add: { material: 'Packed item', t: 10, side: 'inside' } },
  { id: 'peel', group: 'Take away', name: 'Peeled area', hint: 'One face of the board stripped off by hand, half the thickness unless you change it', w: 50, h: 15, add: { side: 'inside' } },
  { id: 'tear', group: 'Take away', name: 'Tear strip', hint: 'Two perforations across the panel; pulled off to open the box', w: 0, h: 8 },
  { id: 'window', group: 'Take away', name: 'Window', hint: 'Opening with round corners', w: 50, h: 30, round: 3 },
  { id: 'hole', group: 'Take away', name: 'Round hole', hint: '', w: 8, h: 8, round: 'full' },
  { id: 'slot', group: 'Take away', name: 'Slot', hint: 'For a tab, about one board thick', w: 25, h: 2 },
  { id: 'notch', group: 'Take away', name: 'Thumb notch', hint: 'Half round on an edge', w: 20, h: 20, round: 'full', edge: true },
  { id: 'hang', group: 'Take away', name: 'Hang hole', hint: 'Euro slot for a shop hook', w: 32, h: 10 },
  { id: 'handle', group: 'Take away', name: 'Hand hole', hint: 'Carrying grip', w: 80, h: 28, round: 'full' },
]
export interface Placing { id: string; w: number; h: number; turned: boolean; side: 'inside' | 'outside' }

const spin = (segs: Seg[], c: Pt, a: number): Seg[] => { const f = (p: Pt): Pt => [c[0] + (p[0] - c[0]) * Math.cos(a) - (p[1] - c[1]) * Math.sin(a), c[1] + (p[0] - c[0]) * Math.sin(a) + (p[1] - c[1]) * Math.cos(a)]; return a ? segs.map(s => ({ ...s, p: f(s.p), q: f(s.q), ...(s.c && { c: s.c.map(f) as [Pt, Pt] }) })) : segs }

/** Two straight cuts across the panel under `at`, stopping at its edges and folds. */
function across(sheet: Sheet, at: Pt, width: number, turned: boolean): Seg[] {
  const f = faceAt(sheet, at)
  if (!f) return []
  const k = turned ? 1 : 0, loop = f.loop.map(i => sheet.pts[i]), b = bounds(loop)
  const line = (off: number): Seg[] => {
    const p: Pt = [...at], q: Pt = [...at]; p[1 - k] += off; q[1 - k] += off; p[k] = (k ? b.y0 : b.x0) - 1; q[k] = (k ? b.y1 : b.x1) + 1
    const hits = loop.flatMap((a, i) => { const x = crossing(p, q, a, loop[(i + 1) % loop.length]); return x ? [lerp(p, q, x[0])] : [] }).sort((x, y) => x[k] - y[k])
    const lo = hits.filter(h => h[k] < at[k]).at(-1), hi = hits.find(h => h[k] > at[k])
    if (!lo || !hi) return []
    // Nothing to perforate where a window or slot is already open
    const stops = [lo, ...f.holes.flatMap(h => h.flatMap((v, i) => { const x = crossing(lo, hi, sheet.pts[v], sheet.pts[h[(i + 1) % h.length]]); return x ? [lerp(lo, hi, x[0])] : [] })), hi].sort((x, y) => x[k] - y[k])
    return stops.slice(1).flatMap((s, i) => (dist(stops[i], s) > 0.05 && faceAt(sheet, lerp(stops[i], s, 0.5)) === f ? [seg('perf', stops[i], s)] : []))
  }
  return [...line(-width / 2), ...line(width / 2)]
}

/** What an item would draw at a point. `cut` shapes are punched out, the rest is added as it is. */
export function shape(doc: Doc, sheet: Sheet, p: Placing, at: Pt): { segs: Seg[]; cut: Seg[][]; marks: Mark[]; at: Pt } {
  const item = ITEMS.find(i => i.id === p.id)!, none = { segs: [], cut: [], marks: [], at }
  let angle = p.turned ? Math.PI / 2 : 0
  if (item.edge) { const e = nearestEdge(doc.segs, at, 25); if (!e) return none; at = e.at; angle = e.along }
  const r = item.round === 'full' ? Math.min(p.w, p.h) / 2 : item.round ?? 0, make = (kind: Kind) => spin(plate(kind, at, p.w, p.h, r), at, angle)
  if (item.id === 'tear') return { ...none, segs: across(sheet, at, p.h, p.turned), marks: [{ id: newId(), type: 'tear', at }] }
  if (item.id === 'hang') return { ...none, cut: [spin(plate('cut', at, p.w, p.h * 0.65, p.h), at, angle), plate('cut', at, p.h, p.h, p.h)] }
  if (!item.add) return { ...none, cut: [make('cut')] }
  const mark: Mark = { id: newId(), type: item.id === 'peel' ? 'peel' : 'add', at, ...(item.add.material && { material: item.add.material }), ...(item.add.t && { t: item.add.t }), side: p.side }
  if (item.id !== 'seal') return { ...none, segs: make(mark.type as Kind), marks: [mark] }
  // The label sits on the half that is on the board; the fold is drawn along the edge, where the board itself has no fold
  const n: Pt = [-Math.sin(angle), Math.cos(angle)], on = [1, -1].find(k => faceAt(sheet, [at[0] + n[0] * k * 2, at[1] + n[1] * k * 2])) ?? 1, d = p.w / 2
  return { ...none, segs: [...make('add'), seg('valley', [at[0] - n[1] * d, at[1] + n[0] * d], [at[0] + n[1] * d, at[1] - n[0] * d])], marks: [{ ...mark, at: [at[0] + (n[0] * on * p.h) / 4, at[1] + (n[1] * on * p.h) / 4] }] }
}

/** The outline of a panel less a margin, as an add-on or a peeled area. */
export function coverPanel(sheet: Sheet, face: number, kind: 'add' | 'peel', margin: number, mark: Partial<Mark>): { segs: Seg[]; marks: Mark[] } | null {
  const loop = sheet.faces[face].loop.map(i => sheet.pts[i]), l = margin > 0 ? inset(loop, margin) : loop, b = bounds(l), segs = polygon(kind, l), o = outlines(segs)[0]
  if (!o || !(b.w > 1 && b.h > 1) || !l.every(p => inLoop(p, loop) || margin <= 0)) return null
  const at: Pt = inLoop([b.cx, b.cy], l) ? [b.cx, b.cy] : lerp(lerp(l[0], l[1], 0.5), [b.cx, b.cy], 0.1)
  return { segs, marks: [{ id: newId(), type: kind, at, ...mark }] }
}

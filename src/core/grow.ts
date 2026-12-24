import { plate } from './extras'
import { foldRoom } from './fold'
import { crossing, faceAt, inLoop, project, type Sheet } from './sheet'
import { bounds, dist, foldAngle, lerp, newId, type Doc, type Mark, type Pt, type Seg } from './types'

/** Space left between the block and each wall unless told otherwise, mm */
export const ROOM = 1

/** The panel a block stands on: its footprint, room on each side, and what the wall folds use up. */
export function basePanel(doc: Doc, room = ROOM): { segs: Seg[]; marks: Mark[] } {
  const more = 2 * room + 2 * foldRoom(doc.board), w = doc.block[0] + more, h = doc.block[1] + more, at: Pt = [w / 2, h / 2]
  return { segs: plate('cut', at, w, h), marks: [{ id: newId(), type: 'base', at }] }
}

interface Edge { seg: Seg; p: Pt; q: Pt; out: Pt; face: number; t: number; onBase: boolean; stretch: number }
/** Straight cut edges with board on one side only, where a wall could go. A line that runs past several panels is one edge for each. */
export function freeEdges(doc: Doc, sheet: Sheet, ids: Set<number>): Edge[] {
  return doc.segs.filter(s => ids.has(s.id) && s.kind === 'cut' && !s.c && dist(s.p, s.q) > 2).flatMap(seg => {
    const l = dist(seg.p, seg.q), n: Pt = [-(seg.q[1] - seg.p[1]) / l, (seg.q[0] - seg.p[0]) / l], pick = (m: Pt) => [1, -1].map(k => faceAt(sheet, [m[0] + n[0] * k * 0.3, m[1] + n[1] * k * 0.3]))
    const runs: { a: number; b: number; face: number; side: number }[] = []
    for (const [a, b] of sheet.edges.filter(e => e.seg.id === seg.id).map(e => [e.u, e.v].map(v => project(sheet.pts[v], seg.p, seg.q)[0]).sort((x, y) => x - y)).sort((x, y) => x[0] - y[0])) {
      const [left, right] = pick(lerp(seg.p, seg.q, (a + b) / 2)), face = left ?? right, last = runs.at(-1)
      if (!face || (left && right)) continue
      if (last && last.face === face.id && Math.abs(last.b - a) < 1e-6) last.b = b; else runs.push({ a, b, face: face.id, side: left ? 1 : -1 })
    }
    return runs.filter(r => (r.b - r.a) * l > 2).map((r): Edge => {
      const face = sheet.faces[r.face], part = sheet.parts[face.part], onBase = part.base === face.id, end = (t: number): Pt => (t < 1e-6 ? seg.p : t > 1 - 1e-6 ? seg.q : lerp(seg.p, seg.q, t))
      // A wall that gets a second fold opposite its first grows by one allowance, so it stays as tall inside as it was
      const facing = !onBase && sheet.hinges.some(h => { const [u, v] = [sheet.pts[h.u], sheet.pts[h.v]]; return (h.a === face.id || h.b === face.id) && foldAngle(h.seg) && Math.abs((v[0] - u[0]) * n[0] + (v[1] - u[1]) * n[1]) < 0.02 * dist(u, v) })
      return { seg, p: end(r.a), q: end(r.b), out: [-n[0] * r.side, -n[1] * r.side], face: r.face, t: part.t, onBase, stretch: facing ? foldRoom(part.t) : 0 }
    })
  })
}

export type Flap = 'panel' | 'glue' | 'tuck'
/** What an edge is most likely to need: a wall on the base, a lid opposite the base on a wall, a glue flap on a wall's side, a tuck on a lid. */
export function guess(sheet: Sheet, e: Edge): Flap {
  if (e.onBase) return 'panel'
  const base = sheet.parts[sheet.faces[e.face].part].base, wall = sheet.hinges.some(h => foldAngle(h.seg) && ((h.a === e.face && h.b === base) || (h.b === e.face && h.a === base)))
  return !wall ? 'tuck' : e.stretch ? 'panel' : 'glue'
}
/** Length to suggest for a new panel: a wall as tall as the block, or a lid that reaches the outside of the wall across. */
export function suggest(doc: Doc, sheet: Sheet, e: Edge, as: Flap = 'panel'): number {
  if (as !== 'panel') return Math.round(Math.max(6, Math.min(15, dist(e.p, e.q) * 0.5)))
  const b = bounds(sheet.faces[sheet.parts[sheet.faces[e.face].part].base].loop.map(i => sheet.pts[i]))
  if (e.onBase) { // the same room above the block as the base leaves around it
    const room = Math.min(b.w - doc.block[0], b.h - doc.block[1]) / 2 - foldRoom(e.t)
    return doc.block[2] + (room > -0.01 && room <= 20 ? Math.max(0, room) : ROOM) + foldRoom(e.t)
  }
  return Math.abs(e.out[0]) * b.w + Math.abs(e.out[1]) * b.h + foldRoom(e.t)
}

/** Turn cut edges into folds with a panel behind each. Its ends stand back so that neighbours do not fill the same corner. */
export function addPanels(doc: Doc, sheet: Sheet, ids: Set<number>, length: number, as: Flap = 'panel'): { doc: Doc; ends: number[]; skipped: number } {
  const edges = freeEdges(doc, sheet, ids), made: Pt[][] = [], ends: number[] = [], grown = new Map<Seg, { a: number; b: number; segs: Seg[] }[]>(), based = new Map<number, Mark>(), glued: Mark[] = []
  const cut = (p: Pt, q: Pt): Seg[] => (dist(p, q) > 0.001 ? [{ id: newId(), kind: 'cut', p, q }] : []), board = sheet.edges.map((e): Pt[] => [sheet.pts[e.u], sheet.pts[e.v]])
  const meets = (box: Pt[], line: Pt[]) => line.some(p => inLoop(p, box)) || line.slice(1).some((q, i) => box.some((p, k) => crossing(line[i], q, p, box[(k + 1) % 4])))
  for (const { seg, p, q, out, face, t, stretch, onBase } of edges) {
    const l = dist(p, q), back = foldRoom(t), at = (u: number, d: number): Pt => { const m = u <= 0 ? p : u >= l ? q : lerp(p, q, u / l); return [m[0] + out[0] * d, m[1] + out[1] * d] }, far = stretch + length, slope = as === 'glue' ? Math.min(length, (l - 2 * back) * 0.35) : as === 'tuck' ? Math.min(3, length * 0.4, (l - 2 * back) * 0.2) : 0 // slanted ends stay clear of the next wall
    const box = [at(back + 0.05, 0.15), at(l - back - 0.05, 0.15), at(l - back - slope - 0.05, far), at(back + slope + 0.05, far)]
    if (l < 2 * back + 1 || faceAt(sheet, at(l / 2, far / 2)) || board.some(b => meets(box, b)) || made.some(o => meets(box, [...o, o[0]]) || inLoop(box[0], o))) continue // too short, or something is in the way
    made.push(box)
    if (as === 'glue') glued.push({ id: newId(), type: 'glue', at: at(l / 2, stretch + length / 2) })
    const end = cut(at(back + slope, far), at(l - back - slope, far)), start = project(p, seg.p, seg.q)[0]
    grown.set(seg, [...(grown.get(seg) ?? []), { a: start, b: start + l / dist(seg.p, seg.q), segs: [...cut(p, at(0, stretch)), ...cut(at(0, stretch), at(back, stretch)), { id: newId(), kind: 'valley', p: at(back, stretch), q: at(l - back, stretch) }, ...cut(at(back, stretch), at(back + slope, far)), ...end, ...cut(at(l - back - slope, far), at(l - back, stretch)), ...cut(at(l - back, stretch), at(l, stretch)), ...cut(at(l, stretch), q)] }])
    ends.push(end[0].id)
    // The base was the biggest panel; say so before a bigger wall takes its place
    const part = sheet.parts[sheet.faces[face].part], f = sheet.faces[part.base].loop.map(i => sheet.pts[i]), b = bounds(f)
    if (!part.mark && onBase) based.set(part.base, { id: newId(), type: 'base', at: [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9].flatMap(v => [0.5, 0.3, 0.7, 0.15, 0.85].map((u): Pt => [b.x0 + b.w * u, b.y0 + b.h * v])).find(s => faceAt(sheet, s)?.id === part.base && doc.marks.every(m => dist(m.at, s) > 6)) ?? [b.cx, b.cy] })
  }
  const segs = doc.segs.flatMap(s => {
    const g = grown.get(s)
    if (!g) return [s]
    const point = (t: number): Pt => (t <= 0 ? s.p : t >= 1 ? s.q : lerp(s.p, s.q, t)), sorted = g.sort((x, y) => x.a - y.a) // what is left of the line stays a cut
    return [...sorted.flatMap(({ a, segs }, i) => [...cut(point(i ? sorted[i - 1].b : 0), point(a)), ...segs]), ...cut(point(sorted.at(-1)!.b), point(1))]
  })
  return { doc: { ...doc, segs, marks: [...doc.marks, ...based.values(), ...glued] }, ends, skipped: edges.length - ends.length }
}

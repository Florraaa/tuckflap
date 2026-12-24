import { plate } from './extras'
import { foldRoom } from './fold'
import { faceAt, type Sheet } from './sheet'
import { bounds, dist, foldAngle, lerp, newId, type Doc, type Mark, type Pt, type Seg } from './types'

/** Space left between the block and each wall unless told otherwise, mm */
export const ROOM = 1

/** The panel a block stands on: its footprint, room on each side, and what the wall folds use up. */
export function basePanel(doc: Doc, room = ROOM): { segs: Seg[]; marks: Mark[] } {
  const more = 2 * room + 2 * foldRoom(doc.board), w = doc.block[0] + more, h = doc.block[1] + more, at: Pt = [w / 2, h / 2]
  return { segs: plate('cut', at, w, h), marks: [{ id: newId(), type: 'base', at }] }
}

interface Edge { seg: Seg; out: Pt; face: number; t: number; onBase: boolean; stretch: number }
/** Straight cut edges with board on one side only, where a wall could go. */
export function freeEdges(doc: Doc, sheet: Sheet, ids: Set<number>): Edge[] {
  return doc.segs.filter(s => ids.has(s.id) && s.kind === 'cut' && !s.c && dist(s.p, s.q) > 2).flatMap(seg => {
    const l = dist(seg.p, seg.q), n: Pt = [-(seg.q[1] - seg.p[1]) / l, (seg.q[0] - seg.p[0]) / l], m = lerp(seg.p, seg.q, 0.5), [a, b] = [1, -1].map(k => faceAt(sheet, [m[0] + n[0] * k * 0.3, m[1] + n[1] * k * 0.3])), face = a ?? b
    if (!face || (a && b)) return []
    const part = sheet.parts[face.part], onBase = part.base === face.id
    // A wall that gets a second fold opposite its first grows by one allowance, so it stays as tall inside as it was
    const facing = !onBase && sheet.hinges.some(h => { const [u, v] = [sheet.pts[h.u], sheet.pts[h.v]]; return (h.a === face.id || h.b === face.id) && foldAngle(h.seg) && Math.abs((v[0] - u[0]) * n[0] + (v[1] - u[1]) * n[1]) < 0.02 * dist(u, v) })
    return [{ seg, out: a ? [-n[0], -n[1]] : n, face: face.id, t: part.t, onBase, stretch: facing ? foldRoom(part.t) : 0 } satisfies Edge]
  })
}

/** Length to suggest for a new panel: a wall as tall as the block, or a lid that reaches the outside of the wall across. */
export function suggest(doc: Doc, sheet: Sheet, e: Edge): number {
  const b = bounds(sheet.faces[sheet.parts[sheet.faces[e.face].part].base].loop.map(i => sheet.pts[i]))
  if (e.onBase) { // the same room above the block as the base leaves around it
    const room = Math.min(b.w - doc.block[0], b.h - doc.block[1]) / 2 - foldRoom(e.t)
    return doc.block[2] + (room >= 0 && room <= 20 ? room : ROOM) + foldRoom(e.t)
  }
  return Math.abs(e.out[0]) * b.w + Math.abs(e.out[1]) * b.h + foldRoom(e.t)
}

/** Turn cut edges into folds with a panel behind each. Its ends stand back so that neighbours do not fill the same corner. */
export function addPanels(doc: Doc, sheet: Sheet, ids: Set<number>, length: number): { doc: Doc; ends: number[]; skipped: number } {
  const segs = new Map(doc.segs.map(s => [s.id, [s]])), ends: number[] = []
  let skipped = 0
  for (const { seg, out, t, stretch } of freeEdges(doc, sheet, ids)) {
    const l = dist(seg.p, seg.q), back = foldRoom(t), go = (p: Pt, d: number): Pt => [p[0] + out[0] * d, p[1] + out[1] * d], at = (u: number, d: number) => go(lerp(seg.p, seg.q, u / l), d), far = stretch + length
    if (l < 2 * back + 1 || [0.05, 0.5, 0.95].some(u => [0.05, 0.5, 0.95].some(v => faceAt(sheet, at(u * l, v * far))))) { skipped++; continue } // too short, or there is board in the way
    const cut = (p: Pt, q: Pt): Seg[] => (dist(p, q) > 0.001 ? [{ id: newId(), kind: 'cut', p, q }] : []), end = cut(at(back, far), at(l - back, far))
    segs.set(seg.id, [...cut(seg.p, at(0, stretch)), ...cut(at(0, stretch), at(back, stretch)), { id: newId(), kind: 'valley', p: at(back, stretch), q: at(l - back, stretch) }, ...cut(at(back, stretch), at(back, far)), ...end, ...cut(at(l - back, far), at(l - back, stretch)), ...cut(at(l - back, stretch), at(l, stretch)), ...cut(at(l, stretch), seg.q)])
    ends.push(end[0].id)
  }
  return { doc: { ...doc, segs: [...segs.values()].flat() }, ends, skipped }
}

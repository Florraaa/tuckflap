import { buildLayers } from './layers'
import { buildSheet, faceAt, type Sheet } from './sheet'
import { bounds, isBoard, isFold, mapSeg, type Doc, type Pt } from './types'

/** True while the board lines are still exactly where the template put them. */
export const follows = (doc: Doc, made: Doc) => {
  const now = doc.segs.filter(s => isBoard(s.kind)), was = made.segs
  return now.length === was.length && now.every((s, i) => s.p === was[i].p && s.q === was[i].q)
}

/**
 * Rebuild a template at another size and keep what the user put on it. Pieces that span most of a panel stretch with
 * it and keep their margins; smaller ones keep their size and their relative position.
 * Returns null when the new version has different panels.
 */
export function carry(doc: Doc, made: Doc, next: Doc): Doc | null {
  const old = buildSheet(doc), now = buildSheet(next), board = doc.segs.filter(s => isBoard(s.kind))
  if (board.length !== next.segs.length || old.faces.length !== now.faces.length) return null
  const box = (s: Sheet, f: number) => bounds(s.faces[f].loop.map(i => s.pts[i]))
  const mover = (face: number, area?: ReturnType<typeof bounds>) => {
    const a = box(old, face), b = box(now, face)
    const axis = (a0: number, a1: number, b0: number, b1: number, p0: number, p1: number) => {
      if (p1 - p0 > (a1 - a0) * 0.6) { const mid = (p0 + p1) / 2; return (v: number) => (v < mid ? b0 + (v - a0) : b1 - (a1 - v)) }
      const c = (p0 + p1) / 2, to = b0 + ((c - a0) / (a1 - a0)) * (b1 - b0); return (v: number) => v - c + to
    }
    return (p: Pt): Pt => { const r = area ?? { x0: p[0], x1: p[0], y0: p[1], y1: p[1] }; return [axis(a.x0, a.x1, b.x0, b.x1, r.x0, r.x1)(p[0]), axis(a.y0, a.y1, b.y0, b.y1, r.y0, r.y1)(p[1])] }
  }
  const { patches } = buildLayers(doc, old), moved = new Map<number, (p: Pt) => Pt>(), madeMarks = new Set(made.marks.map(m => m.id))
  for (const p of patches) { if (!p.faces.length) continue; const f = mover(p.faces[0], bounds(p.outer)); for (const i of p.segs) moved.set(i, f); if (p.mark) moved.set(p.mark.id, f) }
  const marks = doc.marks.filter(m => !madeMarks.has(m.id)).map(m => { const f = faceAt(old, m.at)?.id, go = moved.get(m.id) ?? (f === undefined ? undefined : mover(f)); return go ? { ...m, at: go(m.at) } : m })
  return {
    ...next, grain: doc.grain,
    segs: [...next.segs.map((s, i) => { const u = board[i], o = made.segs[i]; return isFold(u.kind) && (u.kind !== o.kind || u.angle !== o.angle || u.step !== o.step || u.method !== o.method) ? { ...s, kind: u.kind, angle: u.angle, step: u.step, method: u.method } : s }), ...doc.segs.filter(s => !isBoard(s.kind)).map(s => { const go = moved.get(s.id); return go ? mapSeg(s, go) : s })],
    marks: [...next.marks, ...marks],
  }
}

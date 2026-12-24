import { buildLayers, type Layers } from './layers'
import { buildSheet, faceAt, inLoop, type Sheet } from './sheet'
import { bounds, dist, isBoard, isFold, mapSeg, type Doc, type Mark, type Pt, type V3 } from './types'

/** True while every template line is where it was, and any extra fold belongs to an added piece. */
export function follows(doc: Doc, made: Doc, layers: Layers): boolean {
  const now = new Map(doc.segs.map(s => [s.id, s])), own = new Set(made.segs.map(s => s.id)), theirs = new Set(layers.hinges.map(h => h.seg.id))
  return made.segs.every(o => { const s = now.get(o.id); return !!s && isBoard(s.kind) && s.p === o.p && s.q === o.q }) && doc.segs.every(s => own.has(s.id) || !isBoard(s.kind) || theirs.has(s.id))
}

/**
 * Recognise a template in a drawing that was read back from a file or a draft: `made` is the template built afresh from
 * the numbers in the file. Gives the drawing in the template's own lines, or null when a line of the board has changed.
 */
export function relink(read: Doc, made: Doc): Doc | null {
  // A file has its own origin: line the cuts up first
  const [a, b] = [read, made].map(d => bounds(d.segs.filter(s => s.kind === 'cut').flatMap(s => [s.p, s.q]))), move = (p: Pt): Pt => [p[0] + b.cx - a.cx, p[1] + b.cy - a.cy]
  if (!(Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05)) return null
  const doc: Doc = { ...read, segs: read.segs.map(s => mapSeg(s, move)), marks: read.marks.map(m => ({ ...m, at: move(m.at) })) }
  const near = (a: Pt, b: Pt) => dist(a, b) < 0.02, left = new Set(doc.segs), ids = new Map<number, number>()
  const segs = made.segs.map(m => {
    const s = [...left].find(s => isBoard(s.kind) && !s.c === !m.c && ((near(s.p, m.p) && near(s.q, m.q)) || (near(s.p, m.q) && near(s.q, m.p))))
    if (!s) return null
    left.delete(s); ids.set(s.id, m.id)
    const { angle, step, method, kind } = s
    return { ...m, kind, angle, step, method }
  })
  if (segs.some(s => !s)) return null
  const sheet = buildSheet(doc), used = new Set<Mark>(), face = (m: Mark) => faceAt(sheet, m.at)?.id
  // The writer may have moved a label aside, so labels are matched by the panel they are on
  const marks = made.marks.flatMap((m): Mark[] => { const f = face(m), o = doc.marks.find(d => d.type === m.type && !used.has(d) && f !== undefined && face(d) === f); if (!o) return []; used.add(o); return [{ ...o, id: m.id, at: m.at }] })
  const back: Doc = { ...doc, segs: [...(segs as Doc['segs']), ...left], marks: [...marks, ...doc.marks.filter(m => !used.has(m))], drawn: made.drawn, drawnIn: made.drawnIn }
  return follows(back, made, buildLayers(back, buildSheet(back))) ? back : null
}

/**
 * Rebuild a template at another size and keep what the user put on it. Pieces that span most of a panel stretch with
 * it and keep their margins; smaller ones keep their size and their relative position. Changed line kinds, glue marks and
 * assembly settings stay as the user left them.
 * Returns null when the new version has different panels.
 */
export function carry(doc: Doc, made: Doc, next: Doc): Doc | null {
  const old = buildSheet(doc), now = buildSheet(next), byId = new Map(doc.segs.map(s => [s.id, s])), own = new Set(made.segs.map(s => s.id)), board = made.segs.map(s => byId.get(s.id) ?? s)
  if (board.length !== next.segs.length || old.faces.length !== now.faces.length) return null
  const box = (s: Sheet, f: number) => bounds(s.faces[f].loop.map(i => s.pts[i]))
  /** `label` moves in proportion with its piece, so it can never end up outside it */
  const mover = (face: number, area?: ReturnType<typeof bounds>, label = false) => {
    const a = box(old, face), b = box(now, face)
    const axis = (a0: number, a1: number, b0: number, b1: number, p0: number, p1: number) => {
      const low = p0 < a0 - 0.01, high = p1 > a1 + 0.01
      if (low !== high) return (v: number) => v + (low ? b0 - a0 : b1 - a1) // hangs over an edge: stay with that edge
      const lo = b0 + (p0 - a0), hi = b1 - (a1 - p1), span = p1 - p0 > (a1 - a0) * 0.6
      if (span && hi - lo < 1) return (v: number) => b0 + ((v - a0) / (a1 - a0)) * (b1 - b0) // no room left for its margins
      if (span && label) return (v: number) => lo + ((v - p0) / (p1 - p0)) * (hi - lo)
      if (span) { const mid = (p0 + p1) / 2; return (v: number) => (v < mid ? b0 + (v - a0) : b1 - (a1 - v)) }
      const c = (p0 + p1) / 2, to = b0 + ((c - a0) / (a1 - a0)) * (b1 - b0); return (v: number) => v - c + to
    }
    return (p: Pt): Pt => { const r = area ?? { x0: p[0], x1: p[0], y0: p[1], y1: p[1] }; return [axis(a.x0, a.x1, b.x0, b.x1, r.x0, r.x1)(p[0]), axis(a.y0, a.y1, b.y0, b.y1, r.y0, r.y1)(p[1])] }
  }
  const { patches, hinges } = buildLayers(doc, old), moved = new Map<number, (p: Pt) => Pt>(), madeMarks = new Set(made.marks.map(m => m.id))
  for (const p of patches) { if (!p.faces.length) continue; const f = mover(p.faces[0], bounds(p.outer)); for (const i of p.segs) moved.set(i, f); if (p.mark) {
    // Its label moves alike, unless that would leave the piece or drop into its hole
    const outer = p.outer.map(f), holes = p.holes.map(h => h.map(f)), on = (q: Pt) => inLoop(q, outer) && !holes.some(h => inLoop(q, h)), b = bounds(outer), part = mover(p.faces[0], bounds(p.outer), true)
    const spots = Array.from({ length: 361 }, (_, i): Pt => [b.x0 + (b.w * ((i % 19) + 1)) / 20, b.y0 + (b.h * (Math.floor(i / 19) + 1)) / 20])
    moved.set(p.mark.id, at => [f(at), part(at), ...spots].find(on) ?? f(at))
  } for (const h of hinges) if (patches[h.patch] === p) moved.set(h.seg.id, f) }
  const marks = doc.marks.filter(m => !madeMarks.has(m.id)).map(m => { const f = faceAt(old, m.at)?.id, go = moved.get(m.id) ?? (f === undefined ? undefined : mover(f)); return go ? { ...m, at: go(m.at) } : m })
  const here = new Map(doc.marks.map(m => [m.id, m])), same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const template = next.marks.flatMap((n, i): Mark[] => {
    const o = made.marks[i], u = o && here.get(o.id)
    if (!u) return o ? [] : [n]
    const f = dist(u.at, o.at) > 0.01 ? faceAt(old, u.at)?.id : undefined, zero: V3 = [0, 0, 0]
    return [{ ...n, ...(f !== undefined && { at: mover(f)(u.at) }), ...(!same(u.rot, o.rot) && { rot: u.rot }), ...(u.via !== o.via && { via: u.via }), ...(u.step !== o.step && { step: u.step }),
      ...(!same(u.pos ?? zero, o.pos ?? zero) && { pos: (n.pos ?? zero).map((v, k) => v + (u.pos ?? zero)[k] - (o.pos ?? zero)[k]) as V3 }) }]
  })
  return {
    ...next, grain: doc.grain, load: doc.load,
    segs: [...next.segs.map((s, i) => { const u = board[i], o = made.segs[i]; return u.kind !== o.kind || (isFold(u.kind) && (u.angle !== o.angle || u.step !== o.step || u.method !== o.method)) ? { ...s, kind: u.kind, angle: u.angle, step: u.step, method: u.method } : s }), ...doc.segs.filter(s => !own.has(s.id)).map(s => { const go = moved.get(s.id); return go ? mapSeg(s, go) : s })],
    marks: [...template, ...marks],
  }
}

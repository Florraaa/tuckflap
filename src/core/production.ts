import type { Layers, Patch } from './layers'
import { trimCuts, type Sheet } from './sheet'
import { bounds, dist, flatten, isFold, mapSeg, type Doc, type Pt, type Seg } from './types'

export interface CutRow { what: string; material: string; t: number; w: number; h: number; count: number; /** cm² */ area: number; /** grams, all of them together */ weight: number }
export interface Production { rows: CutRow[]; weight: number; cut: number; fold: number; blank: { w: number; h: number } }

const length = (segs: Seg[]) => segs.reduce((n, s) => { const f = flatten(s); return n + f.slice(1).reduce((m, p, i) => m + dist(f[i], p), 0) }, 0)
const holeArea = (sheet: Sheet, f: number) => sheet.faces[f].holes.reduce((n, h) => n + Math.abs(h.reduce((s, i, k) => { const p = sheet.pts[i], q = sheet.pts[h[(k + 1) % h.length]]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2), 0)
export const netArea = (sheet: Sheet, f: number) => sheet.faces[f].area - holeArea(sheet, f)

/** Folds that belong to a stuck-on piece only, such as a seal over an edge: the board has no crease there. */
export function pieceFolds(sheet: Sheet, layers: Layers): Set<number> { const idle = new Set(sheet.idle.map(s => s.id)); return new Set(layers.hinges.map(h => h.seg.id).filter(i => idle.has(i))) }

/** What has to be cut, how much it weighs and how far the knife travels. */
export function production(doc: Doc, sheet: Sheet, layers: Layers): Production {
  const rows: CutRow[] = [], grams = (cm2: number, t: number, density: number) => (cm2 * t * density) / 10000
  sheet.parts.forEach((p, i) => {
    const b = bounds(p.faces.flatMap(f => sheet.faces[f].loop.map(v => sheet.pts[v]))), area = p.faces.reduce((n, f) => n + netArea(sheet, f), 0) / 100
    const peeled = layers.patches.filter(q => q.kind === 'peel' && q.part === i).reduce((n, q) => n + grams(q.area / 100, Math.min(q.t, p.t), p.material.density), 0)
    rows.push({ what: sheet.faces[p.base].name && sheet.parts.length > 1 ? sheet.faces[p.base].name! : sheet.parts.length > 1 ? `Part ${i + 1}` : 'Box', material: p.material.name, t: p.t, w: b.w, h: b.h, count: 1, area, weight: grams(area, p.t, p.material.density) - peeled })
  })
  for (const p of layers.patches) if (p.kind === 'add' && p.faces.length && !p.material.packed) {
    const b = bounds(p.outer), area = p.area / 100, weight = grams(area, p.t, p.material.density), same = rows.find(r => r.what === 'Added' && r.material === p.material.name && Math.abs(r.t - p.t) < 0.001 && Math.abs(r.area - area) < 0.01 && Math.abs(r.w - b.w) < 0.05 && Math.abs(r.h - b.h) < 0.05)
    if (same) { same.count++; same.weight += weight } else rows.push({ what: 'Added', material: p.material.name, t: p.t, w: b.w, h: b.h, count: 1, area, weight })
  }
  const loose = pieceFolds(sheet, layers), board = trimCuts(doc.segs, sheet).filter(s => s.kind === 'cut'), all = bounds(sheet.parts.flatMap(p => p.faces.flatMap(f => sheet.faces[f].loop.map(v => sheet.pts[v]))))
  return { rows, weight: rows.reduce((n, r) => n + r.weight, 0), cut: length(board), fold: length(doc.segs.filter(s => isFold(s.kind) && !loose.has(s.id))), blank: { w: all.w, h: all.h } }
}

/** How many blanks fit on a stock sheet in straight rows. With a set grain the blank may not be turned. */
export function perSheet(blank: { w: number; h: number }, sheet: { w: number; h: number }, gap: number, fixed: boolean) {
  const fit = (w: number, h: number) => (w > 0 && h > 0 ? Math.max(0, Math.floor((sheet.w + gap) / (w + gap))) * Math.max(0, Math.floor((sheet.h + gap) / (h + gap))) : 0)
  // ponytail: rows only; interlocking blanks would need true nesting
  return Math.max(fit(blank.w, blank.h), fixed ? 0 : fit(blank.h, blank.w))
}

/** Lay the extra pieces out in rows, below y = 0 and starting at x = 0, ready to be cut from their own material. */
export function layOut(doc: Doc, patches: Patch[], width: number): { patch: Patch; segs: Seg[]; at: Pt; w: number; h: number }[] {
  const list = patches.filter(p => p.kind === 'add' && p.faces.length && !p.material.packed).map(patch => ({ patch, b: bounds(patch.outer) })).sort((a, b) => a.patch.material.name.localeCompare(b.patch.material.name) || b.b.h - a.b.h)
  let x = 0, y = 0, row = 0
  return list.map(({ patch, b }) => {
    if (x && x + b.w > width) { x = 0; y -= row + 14; row = 0 }
    const move = (p: Pt): Pt => [p[0] - b.x0 + x, p[1] - b.y0 + y - b.h], own = new Set(patch.segs), out = { patch, segs: doc.segs.filter(s => own.has(s.id)).map(s => mapSeg(s, move)), at: [x, y - b.h] as Pt, w: b.w, h: b.h }
    x += b.w + 10; row = Math.max(row, b.h)
    return out
  })
}

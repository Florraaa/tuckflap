import { Euler, Quaternion, Vector3 } from 'three'
import type { Sheet } from './sheet'
import { bounds, lerp, mapSeg, segPoints, type Doc, type Mark, type Pt, type Seg, type V3 } from './types'

const deg = 180 / Math.PI, tidy = (v: number) => Math.round(v * 1e6) / 1e6 + 0
/** How each command moves a point about a centre, and what it does to placements when the whole drawing turns with it. */
const WAYS = {
  'mirror-x': { at: ([x, y]: Pt): Pt => [-x, y], turn: ([a, b, c]: V3): V3 => [a, -b, -c] },
  'mirror-y': { at: ([x, y]: Pt): Pt => [x, -y], turn: ([a, b, c]: V3): V3 => [-a, b, -c] },
  rotate: { at: ([x, y]: Pt): Pt => [-y, x], turn: (r: V3): V3 => { const z = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2), e = new Euler().setFromQuaternion(new Quaternion().setFromEuler(new Euler(...(r.map(v => v / deg) as V3))).premultiply(z).multiply(z.clone().invert())); return [e.x, e.y, e.z].map(v => tidy(v * deg)) as V3 } },
}

/**
 * Mirror or turn lines and labels. Parts are assembled left to right, so when several are involved each turns about its
 * own middle and they keep their order. With the whole drawing, the block and the placement of the parts turn too.
 */
export function flip(doc: Doc, sheet: Sheet, ids: Set<number>, way: keyof typeof WAYS): Doc {
  const { at, turn } = WAYS[way], boxes = sheet.parts.map(p => bounds(p.faces.flatMap(f => sheet.faces[f].loop.map(i => sheet.pts[i])))), all = [...doc.segs, ...doc.marks].every(x => ids.has(x.id))
  const home = (x: Seg | Mark) => { const p = 'at' in x ? x.at : lerp(x.p, x.q, 0.5), far = boxes.map(b => Math.hypot(Math.max(b.x0 - p[0], 0, p[0] - b.x1), Math.max(b.y0 - p[1], 0, p[1] - b.y1))); return far.indexOf(Math.min(...far)) }
  const chosen = [...doc.segs, ...doc.marks].filter(x => ids.has(x.id)), several = new Set(chosen.map(home)).size > 1
  const mid = bounds(chosen.flatMap(x => ('at' in x ? [x.at] : segPoints(x)))), gap = (i: number) => boxes[i].x0 - boxes[i - 1].x1
  // Turned a quarter, parts have another width: line them up again with the gaps they had
  const place: Pt[] = []; for (const [i, b] of boxes.entries()) place.push([way === 'rotate' && all && i ? place[i - 1][0] + (boxes[i - 1].h + b.h) / 2 + Math.max(gap(i), 5) : b.cx, b.cy])
  const move = (x: Seg | Mark) => { const i = several ? home(x) : -1, from: Pt = i < 0 ? [mid.cx, mid.cy] : [boxes[i].cx, boxes[i].cy], to = i < 0 ? from : place[i]; return (p: Pt): Pt => { const q = at([p[0] - from[0], p[1] - from[1]]); return [q[0] + to[0], q[1] + to[1]] } }
  const swing = (v: V3): V3 => { const [x, y] = at([v[0], v[1]]); return [x + 0, y + 0, v[2]] }, swap = way === 'rotate'
  const mark = (m: Mark): Mark => ({ ...m, at: move(m)(m.at), ...(all && { ...(m.pos && { pos: swing(m.pos) }), ...(m.rot && { rot: turn(m.rot) }), ...(swap && m.via && m.via !== 'z' && { via: m.via === 'x' ? 'y' : 'x' }), ...(m.grain !== undefined && { grain: grain(m.grain) }) }) })
  const grain = (g: number) => (((swap ? g + 90 : -g) % 180) + 180) % 180
  return { ...doc, segs: doc.segs.map(s => (ids.has(s.id) ? mapSeg(s, move(s)) : s)), marks: doc.marks.map(m => (ids.has(m.id) ? mark(m) : m)), ...(all && { blockPos: swing(doc.blockPos), ...(swap && { block: [doc.block[1], doc.block[0], doc.block[2]] as V3 }), ...(doc.grain !== undefined && { grain: grain(doc.grain) }) }) }
}

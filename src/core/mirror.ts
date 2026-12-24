import { Euler, Quaternion, Vector3 } from 'three'
import { buildLayers } from './layers'
import { faceAt, type Sheet } from './sheet'
import { bounds, lerp, mapSeg, segPoints, type Doc, type Mark, type Pt, type Seg, type V3 } from './types'

const deg = 180 / Math.PI, tidy = (v: number) => Math.round(v * 1e6) / 1e6 + 0
/** How each command moves a point about a centre, and what it does to placements when the whole drawing turns with it. */
const WAYS = {
  'mirror-x': { at: ([x, y]: Pt): Pt => [-x, y], turn: ([a, b, c]: V3): V3 => [a, -b, -c] },
  'mirror-y': { at: ([x, y]: Pt): Pt => [x, -y], turn: ([a, b, c]: V3): V3 => [-a, b, -c] },
  rotate: { at: ([x, y]: Pt): Pt => [-y, x], turn: (r: V3): V3 => { const z = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2), e = new Euler().setFromQuaternion(new Quaternion().setFromEuler(new Euler(...(r.map(v => v / deg) as V3))).premultiply(z).multiply(z.clone().invert())); return [e.x, e.y, e.z].map(v => tidy(v * deg)) as V3 } },
}

/**
 * Mirror or turn lines and labels about their common middle. Parts are assembled left to right, so with the whole drawing
 * each part turns about its own middle and they keep their order; the block and the placement of the parts turn too.
 */
export function flip(doc: Doc, sheet: Sheet, ids: Set<number>, way: keyof typeof WAYS): Doc {
  const { at, turn } = WAYS[way], quarter = way === 'rotate', all = [...doc.segs, ...doc.marks].every(x => ids.has(x.id)), chosen = [...doc.segs, ...doc.marks].filter(x => ids.has(x.id))
  const groups = all ? together(doc, sheet) : { of: () => 0, boxes: [bounds(chosen.flatMap(x => ('at' in x ? [x.at] : segPoints(x))))] }, { boxes } = groups
  // A quarter turn gives parts another width, and nested ones no longer fit into each other: line those up again
  const row = quarter || boxes.some((a, i) => boxes.some((b, j) => j > i && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1)), wide = (b: Box) => (quarter ? b.h : b.w), place: Pt[] = []
  for (const [i, b] of boxes.entries()) { const gap = i ? b.x0 - boxes[i - 1].x1 : 0; place.push([row && i ? place[i - 1][0] + (wide(boxes[i - 1]) + wide(b)) / 2 + (gap > 0 ? gap : 5) : b.cx, b.cy]) }
  const move = (x: Seg | Mark) => { const i = groups.of(x), b = boxes[i]; return (p: Pt): Pt => { const q = at([p[0] - b.cx, p[1] - b.cy]); return [q[0] + place[i][0], q[1] + place[i][1]] } }
  const swing = (v: V3): V3 => { const [x, y] = at([v[0], v[1]]); return [x + 0, y + 0, v[2]] }, grain = (g: number) => (((quarter ? g + 90 : -g) % 180) + 180) % 180
  const mark = (m: Mark): Mark => ({ ...m, at: move(m)(m.at), ...(all && { ...(m.pos && { pos: swing(m.pos) }), ...(m.rot && { rot: turn(m.rot) }), ...(quarter && m.via && m.via !== 'z' && { via: m.via === 'x' ? 'y' : 'x' }), ...(m.grain !== undefined && { grain: grain(m.grain) }) }) })
  return { ...doc, segs: doc.segs.map(s => (ids.has(s.id) ? mapSeg(s, move(s)) : s)), marks: doc.marks.map(m => (ids.has(m.id) ? mark(m) : m)), ...(all && { blockPos: swing(doc.blockPos), ...(quarter && { block: [doc.block[1], doc.block[0], doc.block[2]] as V3 }), ...(doc.grain !== undefined && { grain: grain(doc.grain) }) }) }
}

type Box = ReturnType<typeof bounds>
/** What has to turn as one: a part with everything on it, and parts that share a cut line. */
function together(doc: Doc, sheet: Sheet): { of: (x: Seg | Mark) => number; boxes: Box[] } {
  const lead = sheet.parts.map((_, i) => i), find = (i: number): number => (lead[i] === i ? i : find(lead[i])), key = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`), sides = new Map<string, number[]>(), owner = new Map<number, number>()
  sheet.parts.forEach((p, i) => { for (const f of p.faces) for (const l of [sheet.faces[f].loop, ...sheet.faces[f].holes]) l.forEach((v, k) => { const e = key(v, l[(k + 1) % l.length]); sides.set(e, [...(sides.get(e) ?? []), i]) }) })
  const own = (id: number, part: number) => { const had = owner.get(id); if (had === undefined) owner.set(id, part); else if (find(had) !== find(part)) lead[Math.max(find(had), find(part))] = Math.min(find(had), find(part)) }
  for (const e of sheet.edges) for (const i of sides.get(key(e.u, e.v)) ?? []) own(e.seg.id, i)
  const { patches, hinges } = buildLayers(doc, sheet)
  for (const p of patches) if (p.part >= 0) for (const id of [...p.segs, ...(p.mark ? [p.mark.id] : []), ...hinges.filter(h => patches[h.patch] === p).map(h => h.seg.id)]) if (!owner.has(id)) owner.set(id, p.part)
  const boxOf = (l: number) => bounds(sheet.parts.flatMap((p, i) => (find(i) === l ? p.faces.flatMap(f => sheet.faces[f].loop.map(v => sheet.pts[v])) : [])))
  const heads = lead.map((_, i) => i).filter(i => find(i) === i), boxes = heads.length ? heads.map(boxOf) : [bounds([...doc.segs, ...doc.marks].flatMap(x => ('at' in x ? [x.at] : segPoints(x))))]
  const near = ([x, y]: Pt) => { const far = boxes.map(b => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1))); return far.indexOf(Math.min(...far)) }
  return { boxes, of: x => { const part = owner.get(x.id) ?? ('at' in x ? faceAt(sheet, x.at)?.part : undefined); return part !== undefined ? heads.indexOf(find(part)) : near('at' in x ? x.at : lerp(x.p, x.q, 0.5)) } }
}

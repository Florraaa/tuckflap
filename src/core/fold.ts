import earcut from 'earcut'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Sheet } from './sheet'
import { bounds, foldAngle, type Doc, type Pt, type V3 } from './types'

/** A hinge as walked from the base outwards. */
export interface Joint { hinge: number; parent: number; child: number; u: Pt; v: Pt; sign: 1 | -1; angle: number; step: number }
export interface Plan {
  joints: Joint[]
  /** Hinges that close a ring of panels; not driven, only checked */
  closing: number[]
  /** Distinct fold steps, in order */
  steps: number[]
  /** Timeline length: fold steps, plus one per extra part to assemble */
  stages: number
}

export function planFold(sheet: Sheet): Plan {
  const joints: Joint[] = [], used = new Set<number>()
  const around = sheet.faces.map(() => [] as number[])
  sheet.hinges.forEach((h, i) => { around[h.a].push(i); around[h.b].push(i) })
  for (const part of sheet.parts) {
    const depth = new Map([[part.base, 0]]), queue = [part.base]
    while (queue.length) {
      const f = queue.shift()!
      for (const i of around[f]) {
        const h = sheet.hinges[i], child = h.a === f ? h.b : h.a
        if (used.has(i)) continue
        if (depth.has(child)) continue
        depth.set(child, depth.get(f)! + 1); queue.push(child); used.add(i)
        const [u, v] = h.a === f ? [h.u, h.v] : [h.v, h.u] // parent on the left
        joints.push({ hinge: i, parent: f, child, u: sheet.pts[u], v: sheet.pts[v], sign: h.seg.kind === 'mountain' ? -1 : 1, angle: foldAngle(h.seg), step: h.seg.step ?? depth.get(child)! })
      }
    }
  }
  const pair = (i: number) => { const h = sheet.hinges[i]; return h.a < h.b ? `${h.a},${h.b}` : `${h.b},${h.a}` }
  const driven = new Set([...used].map(pair))
  const closing = sheet.hinges.map((_, i) => i).filter(i => sheet.faces[sheet.hinges[i].a].part >= 0 && !driven.has(pair(i)))
  const steps = [...new Set(joints.filter(j => j.angle).map(j => j.step))].sort((a, b) => a - b)
  return { joints, closing, steps, stages: steps.length + Math.max(0, sheet.parts.length - 1) }
}

/** Past 90° the pivot moves to the inside skin, so a 180° fold lies flat on itself instead of inside itself. */
const pivot = (deg: number, t: number) => (t / 2 + 0.005) * Math.max(0, (deg - 90) / 90)
const rad = Math.PI / 180
const ease = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c) }

export interface Pose {
  /** One matrix per face; sheet coordinates in, world out. The board is centred on z = 0 in sheet space. */
  faces: (Matrix4 | null)[]
  /** Current angle in degrees per joint */
  angles: number[]
}

const flatCentre = (sheet: Sheet, face: number) => bounds(sheet.faces[face].loop.map(i => sheet.pts[i]))

/** Pose at time t, 0 = flat sheet, 1 = finished pack. */
export function pose(sheet: Sheet, plan: Plan, board: number, t: number): Pose {
  const at = t * plan.stages
  const local: (Matrix4 | null)[] = sheet.faces.map(() => null)
  for (const p of sheet.parts) local[p.base] = new Matrix4()
  const angles = plan.joints.map(j => {
    const a = j.angle * ease(at - plan.steps.indexOf(j.step))
    const o = new Vector3(j.u[0], j.u[1], j.sign * pivot(a, board)), axis = new Vector3(j.v[0] - j.u[0], j.v[1] - j.u[1], 0).normalize()
    const m = new Matrix4().makeTranslation(o).multiply(new Matrix4().makeRotationAxis(axis, -j.sign * a * rad)).multiply(new Matrix4().makeTranslation(o.clone().negate()))
    local[j.child] = local[j.parent]!.clone().multiply(m)
    return a
  })
  const first = sheet.parts[0] && flatCentre(sheet, sheet.parts[0].base)
  const faces = [...local]
  sheet.parts.forEach((part, i) => {
    const c = flatCentre(sheet, part.base), pos = new Vector3(...(part.mark?.pos ?? [0, 0, 0])), rot = part.mark?.rot ?? [0, 0, 0]
    const q = new Quaternion().setFromEuler(new Euler(rot[0] * rad, rot[1] * rad, rot[2] * rad))
    const home = new Matrix4().makeTranslation(-c.cx, -c.cy, 0)
    let place: Matrix4
    if (i === 0) place = new Matrix4().compose(pos, q, new Vector3(1, 1, 1)).multiply(home)
    else {
      // Move beside the pack, then slide home along the chosen axis
      const k = at - plan.steps.length - (i - 1), away = pos.clone(), via = part.mark?.via ?? 'z'
      const size = bounds(part.faces.flatMap(f => sheet.faces[f].loop.map(v => sheet.pts[v])))
      away[via] += via === 'z' ? Math.max(40, Math.min(size.w, size.h) * 0.6) : (via === 'x' ? size.w : size.h) + 20
      const a = ease(k / 0.6), b = ease((k - 0.6) / 0.4)
      const start = new Vector3(c.cx - first.cx, c.cy - first.cy, 0)
      const p = start.lerp(away, a).lerp(pos, b)
      p.z += Math.sin(a * Math.PI) * Math.min(size.w, size.h) * 0.3
      place = new Matrix4().compose(p, new Quaternion().slerp(q, a), new Vector3(1, 1, 1)).multiply(home)
    }
    for (const f of part.faces) if (local[f]) faces[f] = place.clone().multiply(local[f]!)
  })
  return { faces, angles }
}

export interface Fill { pts: Pt[]; tris: number[] }
export const fillFaces = (sheet: Sheet): Fill[] => sheet.faces.map(f => {
  const rings = [f.loop, ...f.holes].map(r => r.map(i => sheet.pts[i]))
  return { pts: rings.flat(), tris: earcut(rings.flat(2), rings.slice(1).map((_, i) => rings.slice(0, i + 1).reduce((n, r) => n + r.length, 0))) }
})

/** Rounded outside corner of one hinge, as a triangle soup in world space. */
export function bend(j: Joint, hingeEnds: [Pt, Pt], angle: number, board: number, parent: Matrix4): number[] {
  if (angle < 0.5) return []
  const off = pivot(angle, board), r = board / 2 + off, z = j.sign * off, n = Math.ceil(angle / 15), out: number[] = []
  const axis = new Vector3(j.v[0] - j.u[0], j.v[1] - j.u[1], 0).normalize()
  const ends = hingeEnds.map(p => new Vector3(p[0], p[1], z))
  const arc = (i: number) => new Vector3(0, 0, -j.sign * r).applyAxisAngle(axis, -j.sign * angle * rad * (i / n))
  const push = (...v: Vector3[]) => v.forEach(p => out.push(...p.clone().applyMatrix4(parent).toArray()))
  for (let i = 0; i < n; i++) {
    const [a, b] = [arc(i), arc(i + 1)], [u, v] = ends
    const ua = u.clone().add(a), ub = u.clone().add(b), va = v.clone().add(a), vb = v.clone().add(b)
    push(ua, va, vb, ua, vb, ub, u, ua, ub, v, vb, va)
  }
  return out
}

// ---- Checks on the finished pack ----

interface Solid { verts: Vector3[]; normals: Vector3[]; edges: Vector3[] }
/** How deep two convex solids overlap; <= 0 means apart. */
function overlap(a: Solid, b: Solid) {
  let depth = Infinity
  const axes = [...a.normals, ...b.normals]
  for (const e of a.edges) for (const f of b.edges) { const c = new Vector3().crossVectors(e, f); if (c.lengthSq() > 1e-6) axes.push(c.normalize()) }
  for (const x of axes) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
    for (const v of a.verts) { const d = v.dot(x); a0 = Math.min(a0, d); a1 = Math.max(a1, d) }
    for (const v of b.verts) { const d = v.dot(x); b0 = Math.min(b0, d); b1 = Math.max(b1, d) }
    depth = Math.min(depth, a1 - b0, b1 - a0)
    if (depth <= 0) return depth
  }
  return depth
}
const extent = (vs: Vector3[]) => ({ lo: vs.reduce((m, v) => m.min(v), new Vector3(Infinity, Infinity, Infinity)), hi: vs.reduce((m, v) => m.max(v), new Vector3(-Infinity, -Infinity, -Infinity)) })
type Box = ReturnType<typeof extent>
const apart = (a: Box, b: Box) => a.lo.x >= b.hi.x || b.lo.x >= a.hi.x || a.lo.y >= b.hi.y || b.lo.y >= a.hi.y || a.lo.z >= b.hi.z || b.lo.z >= a.hi.z

export const SIDES = ['left', 'right', 'front', 'back', 'bottom', 'top'] as const
export type Side = (typeof SIDES)[number]
export interface Report {
  /** Panels occupying the same space. `depth` in mm; about one board thickness means they are simply stacked in one plane. */
  clashes: { a: number; b: number; depth: number }[]
  /** Panels the block runs into */
  blockHits: number[]
  /** Free space on each side of the block, null when that side is open */
  clearance: Record<Side, number | null>
  /** Rings of panels whose shared fold does not meet, mm apart */
  misfits: { hinge: number; gap: number }[]
  /** Outside size of the finished pack */
  size: V3
}

export function blockBox(doc: Doc, sheet: Sheet): { centre: Vector3; size: V3 } {
  const p = sheet.parts[0]?.mark?.pos ?? [0, 0, 0]
  return { centre: new Vector3(p[0] + doc.blockPos[0], p[1] + doc.blockPos[1], p[2] + doc.blockPos[2] + doc.board / 2 + doc.block[2] / 2), size: doc.block }
}

export function inspect(doc: Doc, sheet: Sheet, plan: Plan): Report {
  const t = doc.board, { faces: mats } = pose(sheet, plan, t, 1), fills = fillFaces(sheet)
  const solids = fills.map((f, i) => {
    const m = mats[i]
    if (!m) return null
    const n = new Vector3(0, 0, 1).transformDirection(m), list: (Solid & { box: Box })[] = []
    for (let k = 0; k < f.tris.length; k += 3) {
      const tri = [0, 1, 2].map(o => f.pts[f.tris[k + o]])
      const verts = [-t / 2, t / 2].flatMap(z => tri.map(p => new Vector3(p[0], p[1], z).applyMatrix4(m)))
      const edges = [0, 1, 2].map(o => verts[(o + 1) % 3].clone().sub(verts[o]).normalize())
      list.push({ verts, edges: [...edges, n], normals: [n, ...edges.map(e => new Vector3().crossVectors(e, n))], box: extent(verts) })
    }
    return { list, box: extent(list.flatMap(s => s.verts)) }
  })
  const joined = new Set(sheet.hinges.flatMap(h => [`${h.a},${h.b}`, `${h.b},${h.a}`]))
  const clashes: Report['clashes'] = []
  for (let a = 0; a < solids.length; a++) for (let b = a + 1; b < solids.length; b++) {
    const A = solids[a], B = solids[b]
    if (!A || !B || joined.has(`${a},${b}`) || apart(A.box, B.box)) continue
    let depth = 0
    for (const p of A.list) if (!apart(p.box, B.box)) for (const q of B.list) if (!apart(p.box, q.box)) depth = Math.max(depth, overlap(p, q))
    if (depth > t / 2 + 0.05) clashes.push({ a, b, depth }) // corners always share half a board
  }

  const { centre, size } = blockBox(doc, sheet), half = new Vector3(...size).multiplyScalar(0.5)
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
  const block: Solid = { verts: [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => new Vector3(x, y, z).multiply(half).add(centre)))), normals: axes, edges: axes }
  const blockHits = solids.flatMap((s, i) => (s && s.list.some(p => overlap(p, block) > 0.05) ? [i] : []))
  const clearance = Object.fromEntries(SIDES.map((side, i) => {
    const ax = i >> 1, dir = i & 1 ? 1 : -1, others = [0, 1, 2].filter(k => k !== ax)
    let best = Infinity
    for (const s of solids) for (const p of s?.list ?? []) for (const tri of [p.verts.slice(0, 3), p.verts.slice(3)]) {
      // Clip the panel to the column in front of this side of the block
      let ring = tri.map(v => v.clone().sub(centre))
      for (const k of others) for (const sgn of [1, -1]) {
        const lim = half.getComponent(k) - 0.01, d = (v: Vector3) => lim - sgn * v.getComponent(k)
        ring = ring.flatMap((v, j) => { const w = ring[(j + 1) % ring.length], dv = d(v), dw = d(w); return [...(dv >= 0 ? [v] : []), ...(dv * dw < 0 ? [v.clone().lerp(w, dv / (dv - dw))] : [])] })
      }
      for (const v of ring) { const g = dir * v.getComponent(ax) - half.getComponent(ax); if (g > -half.getComponent(ax)) best = Math.min(best, g) }
    }
    return [side, best === Infinity ? null : best]
  })) as Report['clearance']

  const misfits = plan.closing.flatMap(i => {
    const h = sheet.hinges[i], A = mats[h.a], B = mats[h.b]
    if (!A || !B) return []
    const gap = Math.max(...[h.u, h.v].map(k => { const p = new Vector3(...sheet.pts[k], 0); return p.clone().applyMatrix4(A).distanceTo(p.applyMatrix4(B)) }))
    return gap > 1.5 * t + 0.5 ? [{ hinge: i, gap }] : []
  })
  const all = extent(solids.flatMap(s => (s ? [s.box.lo, s.box.hi] : [])))
  return { clashes, blockHits, clearance, misfits, size: solids.some(Boolean) ? (all.hi.sub(all.lo).toArray() as V3) : [0, 0, 0] }
}

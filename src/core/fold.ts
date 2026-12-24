import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { buildLayers, type Layers, type Piece } from './layers'
import { inLine, inLoop, type Sheet } from './sheet'
import { bounds, foldAngle, type Doc, type Method, type Pt, type V3 } from './types'

/** A turning line, as walked from the base outwards. Parent on the left of u→v. */
export interface Joint {
  hinge: number; patch: number; parent: number; child: number; u: Pt; v: Pt; sign: 1 | -1; angle: number; step: number
  /** Board around the fold: middle and thickness */
  mid: number; t: number; method?: Method
}
export interface Stage { at: number; text: string }
export interface Plan {
  layers: Layers
  joints: Joint[]
  /** Hinges that close a ring of panels; not driven, only checked */
  closing: number[]
  /** Everything that happens, in order: folding, sticking, peeling, placing parts, tearing open */
  stages: Stage[]
  /** Stage at which each part goes to its place (-1 = already there) */
  partStage: number[]
  /** How many stages lead to the closed pack; later ones open it */
  packed: number
}
const TEAR_LAST = 1000
/** Material names inside a sentence: "sticker", but "E-flute" */
export const plain = (name: string) => (/^[A-Z]+-/.test(name) ? name : name.toLowerCase())
const list = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

export function planFold(sheet: Sheet, layers: Layers): Plan {
  const joints: Joint[] = [], used = new Set<number>()
  const around = sheet.faces.map(() => [] as number[])
  sheet.hinges.forEach((h, i) => { around[h.a].push(i); around[h.b].push(i) })
  const pair = (i: number) => { const h = sheet.hinges[i]; return h.a < h.b ? `${h.a},${h.b}` : `${h.b},${h.a}` }, turns = (i: number) => !!foldAngle(sheet.hinges[i].seg)
  // Walk flat joints first, so panels split by a perforation stay one group instead of being reached around a corner.
  // Between two panels that also share a fold, the fold leads and the perforation only follows.
  const bent = new Set(sheet.hinges.map((_, i) => i).filter(turns).map(pair)), turn = (i: number) => (turns(i) ? 1 : bent.has(pair(i)) ? 2 : 0)
  for (const a of around) a.sort((x, y) => turn(x) - turn(y))
  for (const part of sheet.parts) {
    const depth = new Map([[part.base, 0]]), queue = [part.base]
    while (queue.length) {
      const f = queue.shift()!
      for (const i of around[f]) {
        const h = sheet.hinges[i], child = h.a === f ? h.b : h.a
        if (used.has(i) || depth.has(child)) continue
        depth.set(child, depth.get(f)! + 1); queue.push(child); used.add(i)
        const [u, v] = h.a === f ? [h.u, h.v] : [h.v, h.u]
        const thick = layers.creases.filter(c => (c.a === f && c.b === child) || (c.b === f && c.a === child)).sort((a, b) => b.z1 - b.z0 - a.z1 + a.z0)[0] ?? { z0: -part.t / 2, z1: part.t / 2 }
        joints.push({ hinge: i, patch: -1, parent: f, child, u: sheet.pts[u], v: sheet.pts[v], sign: h.seg.kind === 'mountain' ? -1 : 1, angle: foldAngle(h.seg), step: h.seg.step ?? depth.get(child)!, mid: (thick.z0 + thick.z1) / 2, t: Math.max(0, thick.z1 - thick.z0), method: h.seg.method })
      }
    }
  }
  // A second line between the same two panels follows along only when it runs in line with the first
  const driven = new Map([...used].map(i => [pair(i), sheet.hinges[i]]))
  const closing = sheet.hinges.map((_, i) => i).filter(i => { const h = sheet.hinges[i], d = driven.get(pair(i)); return sheet.faces[h.a].part >= 0 && !(d && inLine(sheet, d, h)) })

  const lastFold = Math.max(0, ...joints.filter(j => j.angle).map(j => j.step))
  for (const h of layers.hinges) joints.push({ hinge: -1, patch: h.patch, parent: h.parent, child: h.child, u: h.p, v: h.q, sign: h.seg.kind === 'mountain' ? -1 : 1, angle: foldAngle(h.seg), step: h.seg.step ?? (layers.patches[h.patch].step ?? lastFold) + 1, mid: (h.z0 + h.z1) / 2, t: h.z1 - h.z0 })

  const partAt = sheet.parts.map((p, i) => (i ? p.mark?.step ?? lastFold + i / 1000 : -1)), tears = sheet.faces.filter(f => f.tear && f.part >= 0)
  const moments = new Map<number, { fold: number[]; add: string[]; peel: number; part: number[]; tear: string[]; tuck: string[] }>()
  const when = (at: number) => { if (!moments.has(at)) moments.set(at, { fold: [], add: [], peel: 0, part: [], tear: [], tuck: [] }); return moments.get(at)! }
  for (const j of joints) if (j.angle) j.patch < 0 ? when(j.step).fold.push(j.child) : when(j.step).tuck.push(plain(layers.patches[j.patch].material.name))
  for (const p of layers.patches) if (p.step !== undefined && p.faces.length) p.kind === 'add' ? when(p.step).add.push(`${plain(p.material.name)}${sheet.faces[p.faces[0]].name ? ` to ${sheet.faces[p.faces[0]].name}` : ''}`) : when(p.step).peel++
  partAt.forEach((at, i) => { if (i) when(at).part.push(i) })
  for (const f of tears) when(f.tear!.step ?? TEAR_LAST).tear.push(f.name ?? 'strip')
  const order = [...moments.keys()].sort((a, b) => a - b)
  // A glue flap folds first, the panel beside it next, and the one it holds two steps on; in a drawing without that rhythm, glue at the last fold
  const gluing = new Map<number, number>()
  for (const j of joints) if (j.patch < 0 && j.angle && sheet.faces[j.child].glue) { const at = moments.get(j.step + 2)?.fold.length ? j.step + 2 : lastFold; gluing.set(at, (gluing.get(at) ?? 0) + 1) }
  const say = (names: (string | undefined)[], one: string) => { const known = [...new Set(names.filter((n): n is string => !!n))].sort(), rest = names.filter(n => !n).length; return known.length ? list(rest ? [...known, `${rest} more`] : known) : `${rest} ${one}${rest > 1 ? 's' : ''}` }
  const stages = order.map(at => {
    const m = moments.get(at)!, text = [
      m.fold.length && `Fold ${say(m.fold.map(f => sheet.faces[f].name), 'panel')}`, m.add.length && `Apply ${list([...new Set(m.add)])}`, m.tuck.length && `Fold over ${list([...new Set(m.tuck)])}`,
      m.peel && `Peel ${m.peel} area${m.peel > 1 ? 's' : ''}`, m.part.length && `Place ${list(m.part.map(i => sheet.faces[sheet.parts[i].base].name ?? `part ${i + 1}`))}`, m.tear.length && `Tear off ${list([...new Set(m.tear)])}`, gluing.has(at) && `Glue the ${gluing.get(at)! > 1 ? `${gluing.get(at)} flaps` : 'flap'}`].filter(Boolean).join('. ')
    return { at, text }
  })
  const onlyTears = (at: number) => { const m = moments.get(at)!; return !m.fold.length && !m.add.length && !m.tuck.length && !m.peel && !m.part.length }
  let packed = order.length
  while (packed && onlyTears(order[packed - 1])) packed--
  return { layers, joints, closing, stages, partStage: partAt.map((at, i) => (i ? order.indexOf(at) : -1)), packed }
}
export const plan = (doc: Doc, sheet: Sheet) => planFold(sheet, buildLayers(doc, sheet))

const rad = Math.PI / 180
const ease = (x: number) => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c) }
/**
 * Height of the turning axis. A crease turns about the middle of the board; past 90° it moves to the inside skin, so a
 * 180° fold lies flat on itself. A half cut turns on the uncut inside skin, a V groove on the outside skin.
 */
function pivot(j: Joint, deg: number) {
  if (j.method === 'halfcut') return j.mid + j.sign * (j.t / 2 + 0.005 * Math.max(0, (deg - 90) / 90))
  if (j.method === 'vgroove') return j.mid - (j.sign * j.t) / 2
  return j.mid + j.sign * (j.t / 2 + 0.005) * Math.max(0, (deg - 90) / 90)
}

/** How far the inside face of a panel stands in from its fold line at 90°: the inside size a fold uses up. Same rule as the turning axis. */
export const foldRoom = (t: number, method?: Method) => t / 2 - pivot({ mid: 0, t, sign: 1, method } as Joint, 90)

/** Width and depth left between the walls of a panel, where both opposite sides fold up at 90°. */
export function between(sheet: Sheet, plan: Plan, face: number): { w: number | null; h: number | null } {
  const b = bounds(sheet.faces[face].loop.map(i => sheet.pts[i])), sides: [0 | 1, number][] = [[0, b.x0], [0, b.x1], [1, b.y0], [1, b.y1]]
  const takes = sides.map(([k, v]) => plan.joints.find(j => j.hinge >= 0 && (j.parent === face || j.child === face) && j.angle === 90 && j.sign > 0 && [j.u, j.v].every(p => Math.abs(p[k] - v) < 0.05))).map(j => (j ? foldRoom(j.t, j.method) : null))
  const left = (size: number, x: number | null, y: number | null) => (x === null || y === null ? null : size - x - y)
  return { w: left(b.w, takes[0], takes[1]), h: left(b.h, takes[2], takes[3]) }
}
/** What to change when the block does not fit between two opposite sides: more size, or only a shift. */
export function fitAdvice(low: number | null, high: number | null, room: number): { grow: number } | { shift: number } | null {
  if (low === null || high === null || Math.min(low, high) > -0.01) return null
  const grow = 2 * room - low - high
  return grow > 0.01 ? { grow } : { shift: (high - low) / 2 }
}

export interface Pose {
  /** One matrix per frame; sheet coordinates in, world out */
  frames: (Matrix4 | null)[]
  /** Current angle in degrees per joint */
  angles: number[]
  /** 0 = not yet stuck on or peeled off, 1 = done; per patch */
  done: number[]
  /** 0 = in place, 1 = torn away; per panel */
  torn: number[]
}
const flatCentre = (sheet: Sheet, face: number) => bounds(sheet.faces[face].loop.map(i => sheet.pts[i]))

/** Pose at `at` stages: 0 = flat sheet, plan.packed = closed pack, plan.stages.length = opened. */
export function pose(sheet: Sheet, plan: Plan, at: number): Pose {
  const { joints, layers, stages } = plan, index = new Map(stages.map((s, i) => [s.at, i])), progress = (step: number) => ease(at - index.get(step)!)
  const local: (Matrix4 | null)[] = Array.from({ length: layers.frames }, () => null), partOf: number[] = sheet.faces.map(f => f.part)
  for (const p of sheet.parts) local[p.base] = new Matrix4()
  const angles = joints.map(j => {
    const a = j.angle ? j.angle * progress(j.step) : 0
    const o = new Vector3(j.u[0], j.u[1], pivot(j, a)), axis = new Vector3(j.v[0] - j.u[0], j.v[1] - j.u[1], 0).normalize()
    const m = new Matrix4().makeTranslation(o).multiply(new Matrix4().makeRotationAxis(axis, -j.sign * a * rad)).multiply(new Matrix4().makeTranslation(o.clone().negate()))
    local[j.child] = local[j.parent]!.clone().multiply(m); partOf[j.child] = partOf[j.parent]
    return a
  })
  const first = sheet.parts[0] && flatCentre(sheet, sheet.parts[0].base)
  const places = sheet.parts.map((part, i) => {
    const c = flatCentre(sheet, part.base), pos = new Vector3(...(part.mark?.pos ?? [0, 0, 0])), rot = part.mark?.rot ?? [0, 0, 0], one = new Vector3(1, 1, 1)
    const q = new Quaternion().setFromEuler(new Euler(rot[0] * rad, rot[1] * rad, rot[2] * rad)), home = new Matrix4().makeTranslation(-c.cx, -c.cy, 0)
    if (i === 0) return new Matrix4().compose(pos, q, one).multiply(home)
    // Move beside the pack, then slide home along the chosen axis
    const k = at - plan.partStage[i], away = pos.clone(), via = part.mark?.via ?? 'z'
    const size = bounds(part.faces.flatMap(f => sheet.faces[f].loop.map(v => sheet.pts[v])))
    away[via] += via === 'z' ? Math.max(40, Math.min(size.w, size.h) * 0.6) : (via === 'x' ? size.w : size.h) + 20
    const a = ease(k / 0.6), b = ease((k - 0.6) / 0.4), p = new Vector3(c.cx - first.cx, c.cy - first.cy, 0).lerp(away, a).lerp(pos, b)
    p.z += Math.sin(a * Math.PI) * Math.min(size.w, size.h) * 0.3
    return new Matrix4().compose(p, new Quaternion().slerp(q, a), one).multiply(home)
  })
  return {
    frames: local.map((m, f) => (m && partOf[f] >= 0 ? places[partOf[f]].clone().multiply(m) : null)), angles,
    done: layers.patches.map(p => (p.step === undefined || !p.faces.length ? 1 : progress(p.step))),
    torn: sheet.faces.map(f => (f.tear && f.part >= 0 ? progress(f.tear.step ?? TEAR_LAST) : 0)),
  }
}

/** How far a piece floats off its panel while it is being stuck on, peeled or torn off. null = not there. */
export function lift(p: Piece, now: Pose, plan: Plan): number | null {
  const reach = 45
  let z = 0
  if (p.kind !== 'board') {
    const { side } = plan.layers.patches[p.patch], d = p.kind === 'add' ? 1 - now.done[p.patch] : now.done[p.patch]
    if (d >= 1) return null
    z += side * d * reach
  }
  const torn = p.frame < now.torn.length ? now.torn[p.frame] : 0
  return torn >= 1 ? null : z - torn * reach
}

/** Rounded outside corners of the folds, as triangle soups in world space. */
export function bends(plan: Plan, now: Pose): { patch: number; part: number; frame: number; soup: number[] }[] {
  const out: { patch: number; part: number; frame: number; soup: number[] }[] = []
  plan.joints.forEach((j, i) => {
    const angle = now.angles[i], m = now.frames[j.parent]
    if (angle < 0.5 || !m || now.torn[j.parent] || now.torn[j.child]) return
    const z = pivot(j, angle), n = Math.ceil(angle / 15), axis = new Vector3(j.v[0] - j.u[0], j.v[1] - j.u[1], 0).normalize()
    const sweep = (p: Pt, q: Pt, outer: number, solid: boolean, patch: number) => {
      const r = j.sign * (z - outer)
      if (r < 0.01) return
      const soup: number[] = [], [u, v] = [p, q].map(e => new Vector3(e[0], e[1], z)), arc = (k: number) => new Vector3(0, 0, -j.sign * r).applyAxisAngle(axis, -j.sign * angle * rad * (k / n))
      const push = (...vs: Vector3[]) => vs.forEach(w => soup.push(...w.clone().applyMatrix4(m).toArray()))
      for (let k = 0; k < n; k++) {
        const [a, b] = [arc(k), arc(k + 1)], ua = u.clone().add(a), ub = u.clone().add(b), va = v.clone().add(a), vb = v.clone().add(b)
        push(ua, va, vb, ua, vb, ub)
        if (solid) push(u, ua, ub, v, vb, va)
      }
      out.push({ patch, part: -1, frame: j.parent, soup })
    }
    if (j.patch >= 0) return sweep(j.u, j.v, j.mid - (j.sign * j.t) / 2, false, j.patch)
    for (const c of plan.layers.creases) if ((c.a === j.parent && c.b === j.child) || (c.b === j.parent && c.a === j.child)) {
      if (!j.method && c.z1 - c.z0 > 0.01) sweep(c.p, c.q, j.sign > 0 ? c.z0 : c.z1, true, -1) // a half cut gapes open, a V groove closes up
      for (const s of c.skins) if (plan.layers.patches[s.patch].side === -j.sign && now.done[s.patch] >= 1) sweep(c.p, c.q, j.sign > 0 ? s.z0 : s.z1, false, s.patch)
    }
  })
  return out
}

// ---- Checks on the closed pack ----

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
/** One thing in a clash: a panel, or an add-on when patch >= 0 */
export interface Item { face: number; patch: number }
export interface Report {
  /** Things occupying the same space. `depth` in mm; no deeper than `t` means they are simply stacked in one plane. */
  clashes: { a: Item; b: Item; depth: number; t: number }[]
  /** What the block runs into */
  blockHits: Item[]
  /** Free space on each side of the block, null when that side is open */
  clearance: Record<Side, number | null>
  /** Material standing between the block and the outside, typical over that side */
  wall: Record<Side, { layers: number; t: number; /** Some spots have no board at all */ holed?: boolean }>
  /** Rings of panels whose shared fold does not meet, mm apart */
  misfits: { hinge: number; gap: number }[]
  /** Add-ons too thick to follow a fold they cross */
  stiff: number[]
  /** Outside size of the closed pack */
  size: V3
}

export function blockBox(doc: Doc, sheet: Sheet): { centre: Vector3; size: V3 } {
  const p = sheet.parts[0]?.mark?.pos ?? [0, 0, 0]
  return { centre: new Vector3(p[0] + doc.blockPos[0], p[1] + doc.blockPos[1], p[2] + doc.blockPos[2] + (sheet.parts[0]?.t ?? doc.board) / 2 + doc.block[2] / 2), size: doc.block }
}

export function inspect(doc: Doc, sheet: Sheet, plan: Plan): Report {
  const { layers } = plan, now = pose(sheet, plan, plan.packed), mats = now.frames
  const solids = layers.pieces.flatMap(piece => {
    const m = mats[piece.frame]
    if (!m || piece.kind === 'chip' || lift(piece, now, plan) === null) return [] // gone: torn off before the box closed
    const n = new Vector3(0, 0, 1).transformDirection(m), tris: (Solid & { box: Box })[] = []
    for (let k = 0; k < piece.tris.length; k += 3) {
      const tri = [0, 1, 2].map(o => piece.pts[piece.tris[k + o]])
      const verts = [piece.z0, piece.z1].flatMap(z => tri.map(p => new Vector3(p[0], p[1], z).applyMatrix4(m)))
      const edges = [0, 1, 2].map(o => verts[(o + 1) % 3].clone().sub(verts[o]).normalize())
      tris.push({ verts, edges: [...edges, n], normals: [n, ...edges.map(e => new Vector3().crossVectors(e, n))], box: extent(verts) })
    }
    return tris.length ? [{ piece, tris, t: piece.z1 - piece.z0, n, inv: m.clone().invert(), box: extent(tris.flatMap(s => s.verts)) }] : []
  })

  const joined = new Set(sheet.hinges.flatMap(h => [`${h.a},${h.b}`, `${h.b},${h.a}`])), mitred = new Set(plan.joints.filter(j => j.method === 'vgroove').flatMap(j => [j.parent, j.child]))
  const clashes = new Map<string, Report['clashes'][number]>()
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) {
    const A = solids[i], B = solids[j], a = A.piece, b = B.piece
    if (a.frame === b.frame || (a.patch >= 0 && a.patch === b.patch) || apart(A.box, B.box)) continue
    if (a.kind === 'board' && b.kind === 'board' && joined.has(`${a.face},${b.face}`)) continue
    if ((a.kind === 'add' && A.t <= 0.3) || (b.kind === 'add' && B.t <= 0.3)) continue // paper and tape give way
    // Free flaps of an add-on are meant to lie against the panel next to them
    if ([a, b].some((p, k) => p.kind === 'add' && p.frame >= sheet.faces.length && layers.patches[p.patch].faces.includes([a, b][1 - k].face))) continue
    const t = Math.max(A.t, B.t), corner = mitred.has(a.face) && mitred.has(b.face) ? t : t / 2 // walls always share a corner
    let depth = 0
    for (const p of A.tris) if (!apart(p.box, B.box)) for (const q of B.tris) if (!apart(p.box, q.box)) depth = Math.max(depth, overlap(p, q))
    if (depth <= corner + 0.05) continue
    const item = (p: Piece): Item => ({ face: p.face, patch: p.patch }), key = [a, b].map(p => (p.patch < 0 ? `f${p.face}` : `p${p.patch}`)).sort().join()
    if (depth > (clashes.get(key)?.depth ?? 0)) clashes.set(key, { a: item(a), b: item(b), depth, t: Math.min(A.t, B.t) })
  }

  const { centre, size } = blockBox(doc, sheet), half = new Vector3(...size).multiplyScalar(0.5)
  const axes = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]
  const block: Solid = { verts: [-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => new Vector3(x, y, z).multiply(half).add(centre)))), normals: axes, edges: axes }
  const hits = new Map<string, Item>(), intruder = new Map<Piece, number>()
  for (const { piece, tris, box } of solids) if (tris.some(p => overlap(p, block) > 0.05)) {
    // Something inside the block counts only against the side it would leave by the shortest way
    const lo = box.lo.clone().sub(centre), hi = box.hi.clone().sub(centre), out = SIDES.map((_, i) => half.getComponent(i >> 1) - (i & 1 ? lo.getComponent(i >> 1) : -hi.getComponent(i >> 1)))
    intruder.set(piece, out.indexOf(Math.min(...out)))
    hits.set(`${piece.patch < 0 ? piece.face : ''},${piece.patch}`, { face: piece.face, patch: piece.patch })
  }

  const clearance = {} as Report['clearance'], wall = {} as Report['wall']
  SIDES.forEach((side, i) => {
    const ax = i >> 1, dir = i & 1 ? 1 : -1, others = [0, 1, 2].filter(k => k !== ax)
    let best = Infinity
    for (const s of solids) if ((intruder.get(s.piece) ?? i) === i) for (const p of s.tris) for (const tri of [p.verts.slice(0, 3), p.verts.slice(3)]) {
      // Clip the panel to the column in front of this side of the block
      let ring = tri.map(v => v.clone().sub(centre))
      for (const k of others) for (const sgn of [1, -1]) {
        const lim = half.getComponent(k) - 0.01, d = (v: Vector3) => lim - sgn * v.getComponent(k)
        ring = ring.flatMap((v, j) => { const w = ring[(j + 1) % ring.length], dv = d(v), dw = d(w); return [...(dv >= 0 ? [v] : []), ...(dv * dw < 0 ? [v.clone().lerp(w, dv / (dv - dw))] : [])] })
      }
      for (const v of ring) { const g = dir * v.getComponent(ax) - half.getComponent(ax); if (g > -half.getComponent(ax)) best = Math.min(best, g) }
    }
    clearance[side] = best === Infinity ? null : best
    // Count what a straight line from the block to the outside passes through, at 25 spots
    const spots: { layers: number; t: number }[] = [], ray = new Vector3().setComponent(ax, dir)
    for (let u = -2; u <= 2; u++) for (let v = -2; v <= 2; v++) {
      const o = centre.clone(); o.setComponent(others[0], o.getComponent(others[0]) + u * 0.22 * size[others[0]]); o.setComponent(others[1], o.getComponent(others[1]) + v * 0.22 * size[others[1]])
      const spot = { layers: 0, t: 0 }
      for (const s of solids) {
        if (Math.abs(s.n.dot(ray)) < 0.7) continue
        const p = o.clone().applyMatrix4(s.inv), d = ray.clone().transformDirection(s.inv), k = ((s.piece.z0 + s.piece.z1) / 2 - p.z) / d.z
        const at: Pt = [p.x + d.x * k, p.y + d.y * k]
        if (k > 0 && s.piece.rings.every((r, n) => inLoop(at, r.map(e => e.p)) === (n === 0))) { if (s.t > 0.3) spot.layers++; spot.t += s.t }
      }
      spots.push(spot)
    }
    spots.sort((a, b) => a.t - b.t); wall[side] = { ...spots[12], ...(spots[12].t > 0 && !spots[0].layers && { holed: true }) }
  })

  const misfits = plan.closing.flatMap(i => {
    const h = sheet.hinges[i], A = mats[h.a], B = mats[h.b]
    if (!A || !B) return []
    const gap = Math.max(...[h.u, h.v].map(k => { const p = new Vector3(...sheet.pts[k], 0); return p.clone().applyMatrix4(A).distanceTo(p.applyMatrix4(B)) }))
    return gap > 1.5 * sheet.parts[sheet.faces[h.a].part].t + 0.5 ? [{ hinge: i, gap }] : []
  })
  const bending = new Set(plan.joints.filter(j => j.angle && j.hinge >= 0).flatMap(j => [`${j.parent},${j.child}`, `${j.child},${j.parent}`]))
  const stiff = [...new Set(layers.creases.filter(c => bending.has(`${c.a},${c.b}`)).flatMap(c => c.skins.map(s => s.patch)))].filter(p => layers.patches[p].t > 0.6)
  const all = extent(solids.flatMap(s => [s.box.lo, s.box.hi]))
  return { clashes: [...clashes.values()], blockHits: [...hits.values()], clearance, wall, misfits, stiff, size: solids.length ? (all.hi.sub(all.lo).toArray() as V3) : [0, 0, 0] }
}

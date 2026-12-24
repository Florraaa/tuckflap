import { bounds, dist, flatten, isFold, type Doc, type Kind, type Mark, type Pt, type Seg } from './types'

/** Lines closer than this are treated as touching (mm). */
export const SNAP = 0.1

export interface Edge { u: number; v: number; seg: Seg }
/** Loops are vertex indices; the outer loop runs counter-clockwise. */
export interface Face { id: number; loop: number[]; holes: number[][]; area: number; part: number; glue: boolean }
/** A shared fold (or perforation). Face `a` lies left of u→v, `b` right. */
export interface Hinge { a: number; b: number; u: number; v: number; seg: Seg }
export interface Part { faces: number[]; base: number; mark?: Mark }
export interface Sheet {
  pts: Pt[]; edges: Edge[]; faces: Face[]; hinges: Hinge[]; parts: Part[]
  /** Cut-line ends that meet nothing */
  loose: Pt[]
  /** Fold lines that separate no panels, so nothing can turn on them */
  idle: Seg[]
}

const signedArea = (ps: Pt[]) => ps.reduce((s, p, i) => { const q = ps[(i + 1) % ps.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2

/** Nearest point on a-b: [parameter 0..1, distance] */
export function project(p: Pt, a: Pt, b: Pt): [number, number] {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
  const t = l2 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0
  return [t, Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1])]
}

export function inLoop(p: Pt, loop: Pt[]) {
  let inside = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i], b = loop[j]
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

/** Crossing point of two segments as [t on a-b, t on c-d], or null when parallel or apart. */
export function crossing(a: Pt, b: Pt, c: Pt, d: Pt): [number, number] | null {
  const rx = b[0] - a[0], ry = b[1] - a[1], sx = d[0] - c[0], sy = d[1] - c[1], den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null
}

/** Split every line where others touch it, and merge coincident points and edges. */
function planarize(segs: Seg[]) {
  const raw = segs.flatMap(seg => { const f = flatten(seg); return f.slice(1).map((q, i) => ({ a: f[i], b: q, seg, cuts: [0, 1] })) }).filter(e => dist(e.a, e.b) > 1e-6)
  // ponytail: O(n²) pair scan with a box reject; use a grid if drawings pass ~5k pieces
  const box = raw.map(e => bounds([e.a, e.b]))
  for (let i = 0; i < raw.length; i++) for (let j = i + 1; j < raw.length; j++) {
    const B = box[i], C = box[j]
    if (B.x0 > C.x1 + SNAP || C.x0 > B.x1 + SNAP || B.y0 > C.y1 + SNAP || C.y0 > B.y1 + SNAP) continue
    const e = raw[i], f = raw[j]
    let touched = false
    for (const [x, y] of [[e, f], [f, e]]) for (const p of [x.a, x.b]) {
      const [t, d] = project(p, y.a, y.b)
      if (d < SNAP) { y.cuts.push(t); touched = true }
    }
    const x = !touched && crossing(e.a, e.b, f.a, f.b)
    if (x) { e.cuts.push(x[0]); f.cuts.push(x[1]) }
  }
  const pts: Pt[] = [], grid = new Map<string, number[]>()
  const vertex = (p: Pt) => {
    const gx = Math.floor(p[0] / SNAP), gy = Math.floor(p[1] / SNAP)
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const k of grid.get(`${gx + i},${gy + j}`) ?? []) if (dist(pts[k], p) < SNAP) return k
    const key = `${gx},${gy}`
    grid.set(key, [...(grid.get(key) ?? []), pts.push(p) - 1])
    return pts.length - 1
  }
  // Real endpoints claim vertices first so computed crossings snap to them, not the reverse.
  for (const s of segs) { vertex(s.p); vertex(s.q) }
  const rank: Record<Kind, number> = { cut: 0, perf: 1, valley: 2, mountain: 2 }
  const edges = new Map<string, Edge>()
  for (const e of raw) {
    const ids = e.cuts.sort((a, b) => a - b).map(t => vertex([e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t]))
    for (let i = 1; i < ids.length; i++) {
      const [u, v] = [ids[i - 1], ids[i]]
      if (u === v) continue
      const key = u < v ? `${u},${v}` : `${v},${u}`, old = edges.get(key)
      if (!old || rank[e.seg.kind] > rank[old.seg.kind]) edges.set(key, { u, v, seg: e.seg }) // a fold drawn over a cut wins
    }
  }
  return { pts, edges: [...edges.values()] }
}

export function buildSheet(doc: Doc): Sheet {
  const { pts, edges } = planarize(doc.segs)
  // Half-edges: 2i runs u→v, 2i+1 runs v→u
  const from = (h: number) => (h & 1 ? edges[h >> 1].v : edges[h >> 1].u), to = (h: number) => from(h ^ 1)
  const out: number[][] = pts.map(() => [])
  edges.forEach((_, i) => { out[from(2 * i)].push(2 * i); out[from(2 * i + 1)].push(2 * i + 1) })
  const dir = (h: number) => Math.atan2(pts[to(h)][1] - pts[from(h)][1], pts[to(h)][0] - pts[from(h)][0])
  for (const o of out) o.sort((a, b) => dir(a) - dir(b))

  const faceOf = new Array<number>(edges.length * 2).fill(-1), seen = new Set<number>()
  const faces: Face[] = [], outer: { loop: number[]; walk: number[] }[] = []
  for (let h0 = 0; h0 < edges.length * 2; h0++) {
    if (seen.has(h0)) continue
    const walk: number[] = []
    for (let h = h0; !seen.has(h);) {
      seen.add(h); walk.push(h)
      const o = out[to(h)]
      h = o[(o.indexOf(h ^ 1) - 1 + o.length) % o.length] // next edge clockwise keeps the face on the left
    }
    const loop = walk.map(from), area = signedArea(loop.map(i => pts[i]))
    if (area > 0.01) {
      for (const h of walk) faceOf[h] = faces.length
      faces.push({ id: faces.length, loop: despike(loop), holes: [], area, part: -1, glue: false })
    } else if (area < -0.01) outer.push({ loop, walk })
  }

  const poly = (l: number[]) => l.map(i => pts[i])
  const within = (p: Pt, f: Face) => inLoop(p, poly(f.loop)) && !f.holes.some(h => inLoop(p, poly(h)))
  // An outline floating inside another face is a hole in it
  const nested = new Set<number>()
  for (const { loop, walk } of outer) {
    const own = new Set(loop)
    const host = faces.filter(f => !f.loop.some(v => own.has(v)) && inLoop(pts[loop[0]], poly(f.loop))).sort((a, b) => a.area - b.area)[0]
    if (!host) continue
    host.holes.push(despike(loop))
    for (const h of walk) faceOf[h] = host.id // so a flap cut from the middle of a panel hinges on it
    for (const f of faces) if (f.loop.some(v => own.has(v))) nested.add(f.id)
  }

  const hinges: Hinge[] = [], group = faces.map(f => f.id), neighbours: [number, number][] = []
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  edges.forEach((e, i) => {
    const a = faceOf[2 * i], b = faceOf[2 * i + 1]
    if (a < 0 || b < 0 || a === b) return
    if (e.seg.kind === 'cut') return void neighbours.push([a, b])
    hinges.push({ a, b, u: e.u, v: e.v, seg: e.seg })
    group[find(a)] = find(b)
  })

  const at = (m: Mark) => faces.find(f => within(m.at, f))?.id ?? -1
  const bases = new Map<number, Mark>()
  for (const m of doc.marks) { const f = at(m); if (f >= 0) m.type === 'glue' ? (faces[f].glue = true) : bases.set(f, m) }

  const folded = new Set(hinges.map(h => find(h.a)))
  const offcut = (g: number) => !folded.has(g) && ![...bases.keys()].some(b => find(b) === g) &&
    (nested.has(g) || neighbours.some(([a, b]) => (find(a) === g && folded.has(find(b))) || (find(b) === g && folded.has(find(a)))))
  const parts: Part[] = []
  for (const g of new Set(faces.map(f => find(f.id)))) {
    if (offcut(g)) continue // windows and scrap
    const ids = faces.filter(f => find(f.id) === g).map(f => f.id)
    const base = ids.find(i => bases.has(i)) ?? ids.reduce((a, b) => (faces[b].area > faces[a].area + 0.01 ? b : a))
    parts.push({ faces: ids, base, mark: bases.get(base) })
  }
  // Left to right on the sheet is also the order of assembly
  const left = (p: Part) => Math.min(...p.faces.flatMap(f => faces[f].loop.map(v => pts[v][0])))
  parts.sort((a, b) => left(a) - left(b)).forEach((p, i) => p.faces.forEach(f => (faces[f].part = i)))

  const loose = pts.filter((_, i) => out[i].length === 1 && edges[out[i][0] >> 1].seg.kind === 'cut')
  const working = new Set(hinges.map(h => h.seg.id)), idle = doc.segs.filter(s => isFold(s.kind) && !working.has(s.id))
  return { pts, edges, faces, hinges, parts, loose, idle }
}

/** Drop slits (a-b-a) from a loop so it can be filled. */
function despike(loop: number[]) {
  const l = [...loop]
  for (let i = 0; i < l.length && l.length > 2;) {
    const n = l.length, a = (i - 1 + n) % n, b = (i + 1) % n
    if (l[i] === l[b]) { l.splice(i, 1); i = Math.max(0, i - 2) }
    else if (l[a] === l[b]) { l.splice(i, 1); i = Math.max(0, i - 2) }
    else i++
  }
  return l
}

export const faceAt = (s: Sheet, p: Pt) => s.faces.find(f => f.part >= 0 && inLoop(p, f.loop.map(i => s.pts[i])) && !f.holes.some(h => inLoop(p, h.map(i => s.pts[i]))))

/** Pull line ends that nearly meet onto each other, or onto the line they nearly touch. */
export function closeGaps(segs: Seg[], reach = 1): Seg[] {
  const out = segs.map(s => ({ ...s }))
  const ends = out.flatMap(s => [{ s, k: 'p' as const }, { s, k: 'q' as const }])
  for (const e of ends) {
    const p = e.s[e.k]
    const near = ends.filter(o => o.s !== e.s).map(o => o.s[o.k]).filter(q => dist(p, q) < reach).sort((a, b) => dist(p, a) - dist(p, b))[0]
    if (near) { if (dist(near, e.s[e.k === 'p' ? 'q' : 'p']) > reach) e.s[e.k] = near; continue }
    for (const o of out) if (o !== e.s && !o.c) {
      const [t, d] = project(p, o.p, o.q)
      if (d > 0 && d < reach) { e.s[e.k] = [o.p[0] + (o.q[0] - o.p[0]) * t, o.p[1] + (o.q[1] - o.p[1]) * t]; break }
    }
  }
  return out
}

/** Split straight lines wherever another line touches or crosses them. */
export function splitAtCrossings(segs: Seg[], which: Set<number>, id: () => number): Seg[] {
  return segs.flatMap(s => {
    if (!which.has(s.id) || s.c) return [s]
    const ts = segs.filter(o => o !== s).flatMap(o => {
      const f = flatten(o)
      return f.slice(1).flatMap((q, i) => {
        const x = crossing(s.p, s.q, f[i], q)
        const ends = [f[i], q].map(p => project(p, s.p, s.q)).filter(([, d]) => d < SNAP).map(([t]) => t)
        return x ? [x[0], ...ends] : ends
      })
    }).sort((a, b) => a - b)
    const len = dist(s.p, s.q), stops = [0, ...ts, 1].filter((t, i, a) => !i || (t - a[i - 1]) * len > SNAP)
    if ((1 - stops[stops.length - 1]) * len < SNAP) stops[stops.length - 1] = 1
    const at = (t: number): Pt => (t === 1 ? s.q : [s.p[0] + (s.q[0] - s.p[0]) * t, s.p[1] + (s.q[1] - s.p[1]) * t])
    return stops.slice(1).map((t, i) => ({ ...s, id: i ? id() : s.id, p: at(stops[i]), q: at(t) }))
  })
}

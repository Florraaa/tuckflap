import earcut from 'earcut'
import { material, type Material } from './materials'
import { arrange, faceAt, inLoop, vertices, type Sheet } from './sheet'
import { bounds, dist, flatten, isBoard, isFold, type Doc, type Mark, type Pt, type Seg } from './types'

/** An outlined area on top of the board: something stuck on, or a layer peeled off. */
export interface Patch {
  kind: 'add' | 'peel'; outer: Pt[]; holes: Pt[][]; segs: number[]; mark?: Mark
  t: number; side: 1 | -1; material: Material; step?: number
  /** Panels it touches */
  faces: number[]; part: number
  /** A point on the piece itself, never in one of its holes */
  at: Pt; area: number
}
/** How an edge of a piece shows: hidden seam, bare rim (at folds), or rim with an outline. */
export type EdgeLook = 0 | 1 | 2
/** A flat slab that moves as one. z is measured from the middle of the board; + is the inside of the box. */
export interface Piece {
  kind: 'board' | 'add' | 'chip'
  pts: Pt[]; tris: number[]; rings: { p: Pt; look: EdgeLook }[][]
  z0: number; z1: number
  /** Index into the pose: a panel, or a flap of an add-on that hangs off the board */
  frame: number
  face: number; patch: number; part: number
}
/** A stretch of fold with the board (and anything stuck over it) that is there. */
export interface Crease { a: number; b: number; p: Pt; q: Pt; z0: number; z1: number; skins: { patch: number; z0: number; z1: number }[] }
export interface PatchHinge { patch: number; parent: number; child: number; p: Pt; q: Pt; seg: Seg; z0: number; z1: number }
export interface Layers { patches: Patch[]; pieces: Piece[]; creases: Crease[]; hinges: PatchHinge[]; frames: number; /** Labels or outlines that belong to nothing */ stray: string[] }

/** Follow lines end to end into closed outlines. Where outlines touch, the one drawn next to it wins. */
export function outlines(segs: Seg[]): { loop: Pt[]; segs: Seg[] }[] {
  const { vertex } = vertices(), ends = segs.map(s => [vertex(s.p), vertex(s.q)]), left = new Set(segs.keys()), out: { loop: Pt[]; segs: Seg[] }[] = []
  for (const first of segs.keys()) {
    if (!left.delete(first)) continue
    const start = ends[first][0], loop = flatten(segs[first]).slice(0, -1), used = [segs[first]]
    let at = ends[first][1], last = first
    while (at !== start) {
      const next = [...left].filter(i => ends[i].includes(at)).sort((a, b) => Math.abs(a - last) - Math.abs(b - last))[0]
      if (next === undefined) break
      left.delete(next)
      const forward = ends[next][0] === at, f = flatten(segs[next])
      loop.push(...(forward ? f : f.reverse()).slice(0, -1)); used.push(segs[next])
      at = ends[next][forward ? 1 : 0]; last = next
    }
    if (at === start && loop.length > 2) out.push({ loop, segs: used })
  }
  return out
}

const area = (l: Pt[]) => Math.abs(l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2)
const fill = (rings: Pt[][]) => ({ pts: rings.flat(), tris: earcut(rings.flat(2), rings.slice(1).map((_, i) => rings.slice(0, i + 1).reduce((n, r) => n + r.length, 0))) })
/** Centre of the biggest triangle: a point surely inside, away from the edges. */
function inner({ pts, tris }: { pts: Pt[]; tris: number[] }): Pt {
  let best: Pt = pts[0], size = -1
  for (let i = 0; i < tris.length; i += 3) { const t = [0, 1, 2].map(k => pts[tris[i + k]]), a = area(t); if (a > size) { size = a; best = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3] } }
  return best
}

function findPatches(doc: Doc, sheet: Sheet, stray: string[]): Patch[] {
  const out: Patch[] = []
  for (const kind of ['peel', 'add'] as const) { // a piece set into a peeled area rests on its floor
    const lines = doc.segs.filter(s => s.kind === kind), loops = outlines(lines).map(l => ({ ...l, area: area(l.loop), mark: undefined as Mark | undefined, holes: [] as Pt[][], hole: false }))
    const loosely = lines.length - loops.reduce((n, l) => n + l.segs.length, 0)
    if (loosely) stray.push(`${loosely} ${kind === 'add' ? 'add-on' : 'peel'} line${loosely > 1 ? 's do' : ' does'} not form a closed outline`)
    loops.sort((a, b) => a.area - b.area)
    // Drawing order decides what is stuck on first, and whose label is whose when one piece sits on another's label
    const order = new Map(lines.map((s, i) => [s, i])), drawn = (l: (typeof loops)[number]) => order.get(l.segs[0])!, rank = new Map(doc.marks.map((m, i) => [m, i]))
    const labels = doc.marks.filter(m => m.type === kind).map(m => ({ m, around: loops.filter(l => inLoop(m.at, l.loop)) }))
    for (const { m, around } of labels.sort((a, b) => a.around.length - b.around.length)) { // those with least choice first
      const l = around.find(l => !l.mark)
      if (l) l.mark = m; else stray.push(`An ${kind === 'add' ? 'ADD' : 'PEEL'} label has no outline around it`)
    }
    const byAge = loops.filter(l => l.mark).sort((a, b) => drawn(a) - drawn(b))
    byAge.forEach((a, i) => { for (const b of byAge.slice(i + 1)) if (rank.get(a.mark!)! > rank.get(b.mark!)! && [a, b].every(l => inLoop(a.mark!.at, l.loop) && inLoop(b.mark!.at, l.loop))) [a.mark, b.mark] = [b.mark, a.mark] })
    for (const l of loops) if (!l.mark) { // an unlabelled outline inside another piece is a hole in it
      const host = loops.find(o => o !== l && o.area > l.area && inLoop(l.loop[0], o.loop) && inLoop(inner(fill([l.loop])), o.loop))
      if (host) { host.holes.push(l.loop); host.segs.push(...l.segs); l.hole = true }
    }
    for (const l of loops.filter(l => !l.hole).sort((a, b) => drawn(a) - drawn(b))) {
      const at = inner(fill([l.loop, ...l.holes])), part = sheet.parts[faceAt(sheet, l.mark?.at ?? at)?.part ?? faceAt(sheet, at)?.part ?? 0], m = l.mark
      const mat = m?.material ? material(m.material) : part?.material ?? material(doc.material), board = part?.t ?? doc.board
      out.push({ kind, outer: l.loop, holes: l.holes, segs: l.segs.map(s => s.id), mark: m, t: m?.t ?? (kind === 'peel' ? board / 2 : m?.material ? mat.t : board), side: m?.side === 'outside' ? -1 : 1, material: mat, step: m?.step, faces: [], part: -1, at, area: l.area - l.holes.reduce((n, h) => n + area(h), 0) })
    }
  }
  return out
}

export function buildLayers(doc: Doc, sheet: Sheet): Layers {
  const stray: string[] = [], patches = doc.segs.some(s => !isBoard(s.kind)) || doc.marks.some(m => m.type === 'add' || m.type === 'peel') ? findPatches(doc, sheet, stray) : []
  const pieces: Piece[] = [], creases: Crease[] = [], hinges: PatchHinge[] = [], half = (f: number) => sheet.parts[sheet.faces[f].part].t / 2
  let frames = sheet.faces.length
  const pair = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`)
  const folds = new Set(sheet.hinges.filter(h => h.seg.kind !== 'perf').map(h => pair(h.u, h.v)))
  const peeled = new Set<number>()

  const whole = (f: (typeof sheet.faces)[number]) => {
    const rings = [f.loop, ...f.holes]
    pieces.push({ kind: 'board', ...fill(rings.map(r => r.map(i => sheet.pts[i]))), rings: rings.map(r => r.map((v, i) => ({ p: sheet.pts[v], look: folds.has(pair(v, r[(i + 1) % r.length])) ? 1 : 2 }))), z0: -half(f.id), z1: half(f.id), frame: f.id, face: f.id, patch: -1, part: f.part })
  }
  const plainCrease = (h: Sheet['hinges'][number]) => sheet.faces[h.a].part >= 0 && creases.push({ a: h.a, b: h.b, p: sheet.pts[h.u], q: sheet.pts[h.v], z0: -half(h.a), z1: half(h.a), skins: [] })
  if (!patches.length) {
    for (const f of sheet.faces) if (f.part >= 0) whole(f)
    sheet.hinges.forEach(plainCrease)
    return { patches, pieces, creases, hinges, frames, stray }
  }

  // Overlay everything: every cell is then covered by a panel or not, and by each patch or not
  const net = arrange(doc.segs)
  const cells = net.areas.map(a => {
    const rings = [a.loop, ...a.holes], f = fill(rings.map(r => r.map(i => net.pts[i]))), at = inner(f), face = faceAt(sheet, at)?.id ?? -1
    const on = patches.flatMap((p, i) => (inLoop(at, p.outer) && !p.holes.some(h => inLoop(at, h)) ? [i] : []))
    const h = face >= 0 ? half(face) : 0
    return { rings, fill: f, face, on, z0: -h, z1: h, lo: -h, hi: h }
  })
  const across = new Map<string, number[]>(), edgeSeg = new Map<string, Seg>()
  net.edges.forEach((e, i) => { across.set(pair(e.u, e.v), [net.faceOf[2 * i], net.faceOf[2 * i + 1]]); edgeSeg.set(pair(e.u, e.v), e.seg) })
  const other = (c: number, u: number, v: number) => { const [a, b] = across.get(pair(u, v)) ?? [-1, -1]; return a === c ? b : a }
  const put = (kind: Piece['kind'], c: number, z0: number, z1: number, frame: number, patch: number, look: (o: number, key: string) => EdgeLook) =>
    pieces.push({ kind, ...cells[c].fill, rings: cells[c].rings.map(r => r.map((u, i) => { const v = r[(i + 1) % r.length]; return { p: net.pts[u], look: look(other(c, u, v), pair(u, v)) } })), z0, z1, frame, face: cells[c].face, patch, part: cells[c].face >= 0 ? sheet.faces[cells[c].face].part : patches[patch].part })
  const isCrease = (key: string) => { const s = edgeSeg.get(key); return !!s && isFold(s.kind) }

  patches.forEach((p, i) => {
    const mine = cells.map((_, c) => c).filter(c => cells[c].on.includes(i)), anchored = mine.filter(c => cells[c].face >= 0)
    p.faces = [...new Set(anchored.map(c => cells[c].face))]
    if (!anchored.length) { stray.push(`${p.kind === 'add' ? p.material.name : 'A peel area'} does not touch any panel`); return }
    p.part = sheet.faces[p.faces[0]].part
    if (p.kind === 'peel') {
      for (const c of anchored) {
        const k = cells[c], z0 = k.z0, z1 = k.z1
        if (p.side > 0) k.z1 = Math.max(z0, z1 - p.t); else k.z0 = Math.min(z1, z0 + p.t)
        k.lo = k.z0; k.hi = k.z1; peeled.add(k.face)
        if (p.step !== undefined) put('chip', c, p.side > 0 ? k.z1 : z0, p.side > 0 ? z1 : k.z0, k.face, i, (o, key) => (cells[o]?.on.includes(i) ? 0 : isCrease(key) ? 1 : 2))
      }
      return
    }
    // Which panel, or which free flap, each cell of the add-on moves with
    const frame = new Map(anchored.map(c => [c, cells[c].face]))
    const near = (c: number) => cells[c].rings.flatMap(r => r.map((u, j) => { const v = r[(j + 1) % r.length]; return { o: other(c, u, v), u, v, key: pair(u, v) } })).filter(e => e.o >= 0 && cells[e.o].on.includes(i))
    const level = new Map<number, number>()
    for (const c of anchored) { const f = cells[c].face, top = p.side > 0 ? cells[c].hi : -cells[c].lo; level.set(f, Math.max(level.get(f) ?? -Infinity, top)) } // a stiff piece bridges dips
    const span = (f: number): [number, number] => { const l = level.get(f)!; return p.side > 0 ? [l, l + p.t] : [-l - p.t, -l] }
    // A free bit goes with whatever it shares the longest edge with, whichever line was drawn first; round a fold only when nothing else holds it
    for (;;) {
      const ties = new Map<string, { c: number; o: number; e: ReturnType<typeof near>[number]; l: number }>()
      for (const [c, f] of frame) for (const e of near(c)) if (!frame.has(e.o)) { const k = `${e.o},${isCrease(e.key) ? `x${c}` : f}`, l = dist(net.pts[e.u], net.pts[e.v]), t = ties.get(k); if (t) t.l += l; else ties.set(k, { c, o: e.o, e, l }) }
      const best = [...ties.values()].sort((a, b) => +isCrease(a.e.key) - +isCrease(b.e.key) || (Math.abs(a.l - b.l) > 0.01 ? b.l - a.l : 0))[0]
      if (!best) break
      const { c, e } = best, f = frame.get(c)!
      let to = f
      if (isCrease(e.key)) { to = frames++; level.set(to, level.get(f)!); const [z0, z1] = span(f); hinges.push({ patch: i, parent: f, child: to, p: net.pts[e.u], q: net.pts[e.v], seg: edgeSeg.get(e.key)!, z0, z1 }) }
      frame.set(best.o, to)
    }
    for (const [c, f] of frame) {
      const [z0, z1] = span(f)
      put('add', c, z0, z1, f, i, (o, key) => (!cells[o]?.on.includes(i) ? 2 : frame.get(o) === f ? 0 : isCrease(key) ? 1 : 2))
      if (p.side > 0) cells[c].hi = z1; else cells[c].lo = z0
    }
  })

  for (const f of sheet.faces) if (f.part >= 0 && !peeled.has(f.id)) whole(f)
  cells.forEach((k, c) => { if (k.face >= 0 && peeled.has(k.face) && k.z1 - k.z0 > 0.01) put('board', c, k.z0, k.z1, k.face, -1, (o, key) => { const n = cells[o]; return n?.face !== k.face ? (isCrease(key) ? 1 : 2) : n.z0 === k.z0 && n.z1 === k.z1 ? 0 : 2 }) })

  const joined = new Set(sheet.hinges.map(h => pair(h.a, h.b)))
  net.edges.forEach((e, i) => {
    const [x, y] = [cells[net.faceOf[2 * i]], cells[net.faceOf[2 * i + 1]]]
    if (!x || !y || x.face < 0 || y.face < 0 || x.face === y.face || e.seg.kind === 'cut' || !joined.has(pair(x.face, y.face))) return
    const skins = x.on.filter(p => y.on.includes(p) && patches[p].kind === 'add').map(patch => { const p = pieces.find(q => q.patch === patch && q.frame === x.face)!; return { patch, z0: p.z0, z1: p.z1 } })
    creases.push({ a: x.face, b: y.face, p: net.pts[e.u], q: net.pts[e.v], z0: Math.max(x.z0, y.z0), z1: Math.min(x.z1, y.z1), skins })
  })
  return { patches, pieces, creases, hinges, frames, stray }
}

export const patchSize = (p: Patch) => bounds(p.outer)

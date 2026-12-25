import { formatNumber as fix } from '../core/units'
import { fitAdvice, plain, type Item } from '../core/fold'
import { ROOM } from '../core/grow'
import { closeGaps, cutsOverFolds, faceAt, trimCuts } from '../core/sheet'
import { dist, isBoard, isFold, type V3 } from '../core/types'
import { commit, fromTemplate, run, selectPatch, set, type State } from './store'

interface Issue { text: string; bad: boolean; go?: () => void; fixes?: [string, () => void][] }
const cap = (t: string) => t[0].toUpperCase() + t.slice(1)
/** Folds a flute or grain direction makes harder: along the flutes, or across the grain of thick solid board. */
function hardFolds(s: State, turn: number) {
  return s.sheet.parts.flatMap((p, i) => {
    if (p.grain === undefined) return []
    const a = ((p.grain + turn) * Math.PI) / 180
    return s.plan.joints.filter(j => j.hinge >= 0 && j.angle && s.sheet.faces[j.parent].part === i && !j.method).filter(j => { const c = Math.abs(((j.v[0] - j.u[0]) * Math.cos(a) + (j.v[1] - j.u[1]) * Math.sin(a)) / dist(j.u, j.v)); return p.material.flute ? c > 0.97 : c < 0.25 && p.t >= 0.6 })
  })
}
const turns = new Map<string, number>()
/** Each click on a merged message shows the next place it is about. */
const cycle = (key: string, list: (() => void)[]) => () => { const n = turns.get(key) ?? 0; turns.set(key, n + 1); list[n % list.length]() }

function find(s: State): Issue[] {
  const { sheet, report: r, doc, plan, origin, sized } = s, { patches, hinges, stray } = plan.layers, issues: Issue[] = []
  if (!doc.segs.length) return issues
  const name = (i: Item) => (i.patch >= 0 ? `the ${plain(patches[i.patch].material.name)}` : sheet.faces[i.face].name ?? 'a panel')
  const show = (a: Item, b?: Item) => () => (a.patch >= 0 ? selectPatch(patches[a.patch]) : set({ face: a.face, hover: b && b.patch < 0 ? b.face : -1, sel: new Set() }))
  const pick = (ids: number[]) => () => set({ sel: new Set(ids), face: -1 })
  if (!origin && doc.drawn !== undefined && Math.abs(doc.drawn - doc.board) > 0.01) {
    const was = doc.drawn
    issues.push({ text: `Drawn for ${fix(was)} mm board. Slots and folds have not changed for ${fix(doc.board)} mm`, bad: Math.abs(was - doc.board) > 0.3, fixes: [[`Back to ${fix(was)} mm`, () => commit({ ...doc, board: was, material: doc.drawnIn ?? doc.material })], ['I redrew it', () => commit({ ...doc, drawn: doc.board, drawnIn: doc.material })]] })
  }
  const idle = sheet.idle.filter(x => !hinges.some(h => h.seg.id === x.id)), folds = doc.segs.filter(x => isFold(x.kind))
  // Every line a cut: say what is missing instead of listing the overlaps it causes
  const inner = !folds.length && sheet.parts.length > 1 && !sheet.parts.some(p => p.mark) ? doc.segs.filter(x => x.kind === 'cut' && between(s, x.id)).map(x => x.id) : []
  if (inner.length) issues.push({ text: `Every line is a cut, so the box is in ${sheet.parts.length} loose pieces. Select the lines that fold and choose Fold up`, bad: true, fixes: [['Select the inside lines', pick(inner)]] })
  const outer = new Set(idle.filter(x => outside(s, x.id)).map(x => x.id))
  if (outer.size > 2) issues.push({ text: `${outer.size} outer edges are marked as folds, so they would not be cut`, bad: true, go: pick([...outer]), fixes: [['Make them Cut', () => commit({ ...doc, segs: doc.segs.map(x => { if (!outer.has(x.id)) return x; const { angle: _, step: __, method: ___, ...rest } = x; return { ...rest, kind: 'cut' as const } }) })]] })
  const left = idle.filter(x => outer.size <= 2 || !outer.has(x.id))
  if (sheet.loose.length) issues.push({ text: `${sheet.loose.length} cut end${sheet.loose.length > 1 ? 's' : ''} not joined to anything`, bad: !sheet.faces.length, fixes: gapped(s) ? [['Close gaps', () => run('close-gaps')]] : [] })
  if (!sheet.faces.length) issues.push({ text: 'No closed panel yet, so there is nothing to fold', bad: true })
  if (left.length) issues.push({ text: `${left.length} fold line${left.length > 1 ? 's do' : ' does'} not run edge to edge`, bad: true, go: pick(left.map(x => x.id)) })
  const tidy = trimCuts(doc.segs, sheet), under = doc.segs.length - tidy.filter(x => doc.segs.includes(x)).length
  if (under) issues.push({ text: `${under} cut line${under > 1 ? 's lie' : ' lies'} on a fold or on another cut. Cutting files leave the doubled part out`, bad: false, fixes: [...(r.misfits.length ? [['Cut here instead', () => commit({ ...doc, segs: cutsOverFolds(doc.segs) })] as [string, () => void]] : []), ['Remove it', () => commit({ ...doc, segs: tidy })]] })
  const curved = folds.filter(x => x.c)
  if (curved.length) issues.push({ text: `${curved.length} curved fold${curved.length > 1 ? 's' : ''} kept flat. Only straight lines can fold`, bad: false, go: pick(curved.map(x => x.id)) })
  for (const t of stray) issues.push({ text: t, bad: true })
  if (r.misfits.length) {
    const worst = Math.max(...r.misfits.map(m => m.gap)), key = 'misfit'
    issues.push({ text: `Panels miss each other by ${worst.toFixed(1)} mm${r.misfits.length > 1 ? ` at ${r.misfits.length} folds` : ' at this fold'}. Where folds cross at a corner, the corner needs a cut`, bad: true, go: cycle(key, r.misfits.map(m => pick([sheet.hinges[m.hinge].seg.id]))) })
  }
  if (sized && sheet.parts.length && !inner.length) {
    const under = r.blockHits.filter(h => h.patch >= 0 && patches[h.patch].kind === 'add' && patches[h.patch].side > 0 && patches[h.patch].faces.includes(sheet.parts[0].base)), rise = -(r.clearance.bottom ?? 0)
    if (r.blockHits.length) issues.push({ text: `The product runs into ${r.blockHits.length === 1 ? name(r.blockHits[0]) : `${r.blockHits.length} things`}`, bad: true, go: cycle('hit', r.blockHits.map(h => show(h))),
      fixes: under.length && rise > 0.05 ? [[`Rest it on top, ${fix(rise)} mm higher`, () => (origin ? fromTemplate(origin.id, { ...origin.spec, pad: (origin.spec.pad ?? 0) + rise }, true) : commit({ ...doc, blockPos: [doc.blockPos[0], doc.blockPos[1], doc.blockPos[2] + rise] }))]] : [] })
    // A hand-drawn box: say how much to change, thickness included. A template has its own numbers for this
    if (!origin && sheet.parts.length === 1) {
      for (const [k, low, high, more, axis] of [[0, r.clearance.left, r.clearance.right, 'wider', 'right'], [1, r.clearance.front, r.clearance.back, 'deeper', 'back']] as const) {
        const a = fitAdvice(low, high, ROOM)
        if (a && 'grow' in a) issues.push({ text: `Make the base, and any panel that covers it, ${fix(a.grow)} mm ${more} for ${ROOM} mm on each side`, bad: false })
        else if (a) issues.push({ text: `There is room if the block moves ${fix(Math.abs(a.shift))} mm to the ${a.shift > 0 ? axis : k ? 'front' : 'left'}`, bad: false, fixes: [['Move it', () => commit({ ...doc, blockPos: doc.blockPos.map((v, i) => (i === k ? v + a.shift : v)) as V3 })]] })
      }
      if (r.clearance.top !== null && r.clearance.top < -0.01) issues.push({ text: `Make the walls ${fix(ROOM - r.clearance.top)} mm taller for ${ROOM} mm above the product`, bad: false })
    }
    for (const [a, b, words] of [['left', 'right', 'left and right'], ['front', 'back', 'front and back']] as const) { const [u, v] = [r.clearance[a], r.clearance[b]]; if (u !== null && v !== null && Math.min(u, v) > -0.01 && u + v < 0.6) issues.push({ text: `Almost no room to slide the product in: ${(u + v).toFixed(1)} mm in all, ${words}`, bad: false }) }
  }
  for (const p of r.stiff) issues.push({ text: `${cap(name({ face: -1, patch: p }))} is ${fix(patches[p].t)} mm thick and lies across a fold. Split it at the fold`, bad: true, go: show({ face: -1, patch: p }) })
  if (!inner.length) for (const stacked of [true, false]) {
    const same = r.clashes.filter(c => c.depth <= c.t * 1.1 === stacked), say = (c: (typeof same)[number]) => `${cap(name(c.a))} and ${name(c.b)} ${stacked ? `share one plane. Move a fold by ${fix(c.t)} mm so they stack` : `cut through each other by ${c.depth.toFixed(1)} mm`}`
    if (same.length > 2) issues.push({ text: stacked ? `${same.length} places where two layers sit in the same space. Move a fold by ${fix(Math.max(...same.map(c => c.t)))} mm so they stack` : `${same.length} places where panels cut through each other, by up to ${Math.max(...same.map(c => c.depth)).toFixed(1)} mm`, bad: !stacked, go: cycle(`clash${stacked}`, same.map(c => show(c.a, c.b))) })
    else for (const c of same) issues.push({ text: say(c), bad: !stacked, go: show(c.a, c.b) })
  }
  const bent = plan.joints.filter(j => j.hinge >= 0 && j.angle), walls = sized ? doc.block[2] : Infinity
  for (const p of sheet.parts.filter((p, i, all) => all.findIndex(o => o.t === p.t && o.material === p.material) === i)) {
    const own = bent.filter(j => sheet.parts[sheet.faces[j.parent].part].t === p.t)
    if (own.length && p.t > 0.6 && p.t * 4 > walls) issues.push({ text: `${fix(p.t)} mm board is thick for walls this low, so the folds may not close neatly`, bad: false })
    if (!p.material.flute && p.t >= 1 && own.some(j => !j.method && j.angle >= 45)) issues.push({ text: `${p.material.name} this thick does not crease well. Use a thinner board, or have the folds V-grooved`, bad: false })
  }
  const now = hardFolds(s, 0), other = hardFolds(s, 90)
  if (now.length > other.length) issues.push({ text: `${now.length} folds run ${sheet.parts[0].material.flute ? 'along the flutes, where creases tend to wander' : 'across the grain, where thick board may crack'}. The other direction leaves ${other.length || 'none'}`, bad: false, go: pick(now.map(j => sheet.hinges[j.hinge].seg.id)), fixes: doc.grain === undefined ? [] : [['Turn the board', () => commit({ ...doc, grain: (doc.grain! + 90) % 180 })]] })
  return issues
}
/** There is a gap small enough for Close Small Gaps to close. */
const gapped = (s: State) => { const own = s.doc.segs.filter(x => isBoard(x.kind)); return closeGaps(own).some((g, i) => dist(g.p, own[i].p) > 1e-6 || dist(g.q, own[i].q) > 1e-6) }
/** Sides of a line that have board on them */
const sidesOf = (s: State, id: number) => { const seg = s.doc.segs.find(x => x.id === id)!, l = dist(seg.p, seg.q) || 1, m = [(seg.p[0] + seg.q[0]) / 2, (seg.p[1] + seg.q[1]) / 2], n = [-(seg.q[1] - seg.p[1]) / l, (seg.q[0] - seg.p[0]) / l]; return [1, -1].filter(k => at(s, m[0] + n[0] * k * 0.3, m[1] + n[1] * k * 0.3)).length }
const between = (s: State, id: number) => { const x = s.doc.segs.find(g => g.id === id)!; return !x.c && sidesOf(s, id) === 2 }
const outside = (s: State, id: number) => sidesOf(s, id) < 2
const at = (s: State, x: number, y: number) => faceAt(s.sheet, [x, y])

let last: { doc: unknown; report: unknown; origin: unknown; sized: boolean; list: Issue[] } | null = null
/** Everything worth telling, worst first. Worked out once per change. */
export function issues(s: State): Issue[] {
  if (last && last.doc === s.doc && last.report === s.report && last.origin === s.origin && last.sized === s.sized) return last.list
  last = { doc: s.doc, report: s.report, origin: s.origin, sized: s.sized, list: find(s) }
  return last.list
}
/** One line that sums the checks up. */
export function verdict(s: State): { text: string; tone: 'bad' | 'warn' | 'ok' } {
  const list = issues(s), bad = list.filter(i => i.bad).length, n = list.length
  if (n) return { text: `${n} thing${n > 1 ? 's' : ''} to ${bad ? 'fix' : 'look at'}`, tone: bad ? 'bad' : 'warn' }
  return s.sized ? { text: 'Fits, and folds without colliding', tone: 'ok' } : { text: 'Folds without colliding. Fit not checked: no product size', tone: 'warn' }
}

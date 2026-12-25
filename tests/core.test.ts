import { readLength } from '../src/core/units'
import { Vector3 } from 'three'
import { describe, expect, test } from 'vitest'
import { between, fitAdvice, inspect, lift, plan as planOf, pose } from '../src/core/fold'
import { buildSheet, closeGaps, cutsOverFolds, trimCuts, splitAtCrossings, wholeFolds } from '../src/core/sheet'
import { carry, follows } from '../src/core/carry'
import { ITEMS, clearOfHoles, coverPanel, plate, punch, shape } from '../src/core/extras'
import { strength } from '../src/core/strength'
import { addPanels, basePanel, freeEdges, guess, suggest } from '../src/core/grow'
import { flip } from '../src/core/mirror'
import { TEMPLATES, type Spec } from '../src/core/templates'
import { bounds, dist, emptyDoc, newId, type Doc, type Kind, type Mark, type Pt } from '../src/core/types'

const line = (kind: Kind, p: Pt, q: Pt, more = {}) => ({ id: newId(), kind, p, q, ...more })
const box = (x0: number, y0: number, x1: number, y1: number) => [line('cut', [x0, y0], [x1, y0]), line('cut', [x1, y0], [x1, y1]), line('cut', [x1, y1], [x0, y1]), line('cut', [x0, y1], [x0, y0])]
const run = (doc: Doc) => { const sheet = buildSheet(doc), plan = planOf(doc, sheet); return { sheet, plan, report: inspect(doc, sheet, plan) } }
const SPEC: Spec = { block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }, template = (id: string, spec: Partial<Spec> = {}) => TEMPLATES.find(t => t.id === id)!.make({ ...SPEC, ...spec })

test('two panels fold up to a right angle', () => {
  const doc = { ...emptyDoc(), board: 1, segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50])] }
  const { sheet, report } = run(doc)
  expect(sheet.faces.length).toBe(2)
  expect(sheet.loose).toEqual([])
  expect(report.size.map(v => +v.toFixed(3))).toEqual([60.5, 50, 40.5])
})

test('windows are scrap, slits are not, and U-cuts make flaps', () => {
  const doc = { ...emptyDoc(), segs: [...box(0, 0, 100, 100), ...box(10, 10, 20, 20), line('cut', [30, 30], [40, 30]),
    line('cut', [50, 50], [50, 70]), line('cut', [50, 70], [80, 70]), line('cut', [80, 70], [80, 50]), line('valley', [50, 50], [80, 50])] }
  const s = buildSheet(doc)
  expect(s.parts.length).toBe(1)
  expect(s.parts[0].faces.length).toBe(2)
  expect(s.faces.filter(f => f.part < 0).length).toBe(1)
})

test('open outlines are reported and can be closed', () => {
  const segs = box(0, 0, 50, 50); segs[3] = line('cut', [0, 50], [0, 0.6])
  expect(buildSheet({ ...emptyDoc(), segs }).loose.length).toBe(2)
  expect(buildSheet({ ...emptyDoc(), segs: closeGaps(segs) }).faces.length).toBe(1)
})

test('a crease splits where other lines touch it', () => {
  const long = line('valley', [0, 0], [90, 0])
  const out = splitAtCrossings([long, line('cut', [30, 0], [30, 9]), line('cut', [60, -5], [60, 5])], new Set([long.id]), newId)
  expect(out.filter(s => s.kind === 'valley').map(s => [s.p[0], s.q[0]])).toEqual([[0, 30], [30, 60], [60, 90]])
})

test('the checks catch a block that is too big, walls that collide and rings that do not meet', () => {
  const doc = TEMPLATES.find(t => t.id === 'mailer')!.make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 })
  expect(run({ ...doc, block: [110, 80, 30] }).report.blockHits.length).toBeGreaterThan(0)
  const flat = { ...emptyDoc(), board: 1, segs: [...box(0, 0, 100, 40), line('valley', [40, 0], [40, 40]), line('valley', [60, 0], [60, 40])] }
  expect(run(flat).report.clashes.length).toBe(0)
  const crossed = { ...flat, segs: flat.segs.map(s => (s.kind === 'valley' ? { ...s, angle: 130 } : s)) }
  expect(run(crossed).report.clashes[0].depth).toBeGreaterThan(1)
  const ring = { ...emptyDoc(), board: 1, segs: [...box(0, 0, 80, 80), line('valley', [40, 0], [40, 40]), line('valley', [40, 40], [40, 80]), line('valley', [0, 40], [40, 40]), line('valley', [40, 40], [80, 40])] }
  expect(run(ring).report.misfits.length).toBeGreaterThan(0)
})

// ---- Layers. A 60 mm base with one 40 mm wall on the right, 1 mm board, 50 x 30 x 20 block. ----
const mark = (type: Mark['type'], at: Pt, more: Partial<Mark> = {}): Mark => ({ id: newId(), type, at, ...more })
const rect = (kind: Kind, x0: number, y0: number, x1: number, y1: number) => box(x0, y0, x1, y1).map(s => ({ ...s, kind }))
const wall = (more: Partial<Doc> = {}, fold = {}): Doc => ({ ...emptyDoc(), board: 1, block: [50, 30, 20], ...more, segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50], fold), ...(more.segs ?? [])] })

test('a strip glued on takes up room, stacks, and adds a layer to the wall', () => {
  const bare = run(wall()).report
  expect(bare.clearance.right).toBeCloseTo(4.5, 3); expect(bare.wall.right).toEqual({ layers: 1, t: 1 })
  const one = wall({ segs: rect('add', 62, 5, 98, 45), marks: [mark('add', [80, 25], { t: 2, material: 'Greyboard' })] }), r = run(one).report
  expect(r.clearance.right).toBeCloseTo(2.5, 3); expect(r.wall.right).toEqual({ layers: 2, t: 3 }); expect(r.clashes).toEqual([])
  const two = { ...one, segs: [...one.segs, ...rect('add', 65, 10, 95, 40)], marks: [...one.marks, mark('add', [90, 38], { t: 1.5 })] }
  expect(run(two).report.clearance.right).toBeCloseTo(1, 3)
  const out = { ...one, marks: [mark('add', [80, 25], { t: 2, side: 'outside' })] }, o = run(out).report
  expect(o.clearance.right).toBeCloseTo(4.5, 3); expect(o.size[0]).toBeCloseTo(bare.size[0] + 2, 3)
})

test('an add-on can have a hole, and an unlabelled one uses the same board', () => {
  const { plan } = run(wall({ segs: [...rect('add', 5, 5, 55, 45), ...rect('add', 20, 20, 40, 30)] }))
  expect(plan.layers.patches.length).toBe(1)
  expect(plan.layers.patches[0].area).toBeCloseTo(50 * 40 - 20 * 10, 3); expect(plan.layers.patches[0].t).toBe(1)
})

test('a pad that is too thick counts against its own side only', () => {
  const r = run(wall({ segs: rect('add', 62, 10, 98, 40), marks: [mark('add', [80, 25], { t: 7, material: 'Foam' })] })).report
  expect(r.clearance.right).toBeCloseTo(-2.5, 3); expect(r.clearance.left).toBe(null); expect(r.clearance.top).toBe(null); expect(r.blockHits).toEqual([{ face: expect.any(Number), patch: 0 }])
})

test('peeling a layer gives room back and thins the wall', () => {
  const r = run(wall({ segs: rect('peel', 60, 0, 100, 50), marks: [mark('peel', [80, 25], { t: 0.6 })] }))
  expect(r.report.wall.right.t).toBeCloseTo(0.4, 5)
  // The fold turns about the middle of the 0.4 mm that is left, so the inner skin sits 0.2 mm inside the fold line
  expect(r.report.clearance.right).toBeCloseTo(4.8, 3)
  const later = run(wall({ segs: rect('peel', 65, 5, 95, 45), marks: [mark('peel', [80, 25], { t: 0.6, step: 1 })] })), chip = later.plan.layers.pieces.find(p => p.kind === 'chip')!
  expect(lift(chip, pose(later.sheet, later.plan, 0), later.plan)).toBe(0); expect(lift(chip, pose(later.sheet, later.plan, 1), later.plan)).toBe(null)
})

test('tape follows folds, and wraps over an edge on its own fold', () => {
  // Across the board fold: thin is fine, thick is reported
  const over = (t: number) => run(wall({ segs: rect('add', 50, 20, 70, 30), marks: [mark('add', [55, 25], { t, material: 'Paper', side: 'outside' })] }))
  expect(over(0.1).report.stiff).toEqual([]); expect(over(2).report.stiff).toEqual([0])
  // Hanging 10 mm off the left edge, then folded up there by 90°
  const seal = run(wall({ segs: [...rect('add', -10, 20, 10, 30), line('valley', [0, 20], [0, 30], { step: 3 })], marks: [mark('add', [5, 25], { t: 0.1, material: 'Clear tape', side: 'outside', step: 2 })] }))
  expect(seal.plan.stages.map(s => s.text)).toEqual(['Fold 1 panel', 'Apply clear tape', 'Fold over clear tape'])
  const free = seal.plan.joints.find(j => j.patch === 0)!; expect(free.parent).toBeLessThan(2); expect(free.child).toBe(2)
  const tip = new Vector3(-10, 25, -0.55).applyMatrix4(pose(seal.sheet, seal.plan, 3).frames[2]!), root = new Vector3(0, 25, -0.55).applyMatrix4(pose(seal.sheet, seal.plan, 3).frames[2]!)
  expect(tip.z - root.z).toBeCloseTo(10, 3); expect(tip.x - root.x).toBeCloseTo(0, 3)
  expect(seal.plan.packed).toBe(3)
})

test('a tear strip leaves last and does not count against the closed pack', () => {
  const doc = wall({ segs: [line('perf', [80, 0], [80, 50]), line('perf', [90, 0], [90, 50])], marks: [mark('tear', [85, 25]), mark('name', [86, 20], { text: 'Strip' })] }), { sheet, plan, report } = run(doc)
  expect(plan.stages.map(s => s.text)).toEqual(['Fold 1 panel', 'Tear off Strip']); expect(plan.packed).toBe(1)
  expect(report.size[2]).toBeCloseTo(40.5, 3)
  const torn = sheet.faces.find(f => f.tear)!.id, piece = plan.layers.pieces.find(p => p.face === torn)!
  expect(lift(piece, pose(sheet, plan, 1), plan)).toBeCloseTo(0, 9); expect(lift(piece, pose(sheet, plan, 2), plan)).toBe(null)
})

test('each part can use its own board', () => {
  const doc = { ...wall(), segs: [...wall().segs, ...box(150, 0, 190, 50)], marks: [mark('board', [170, 25], { t: 3, material: 'B-flute' })] }
  expect(run(doc).sheet.parts.map(p => [p.t, p.material.name])).toEqual([[1, 'E-flute'], [3, 'B-flute']])
})

test('half cuts and V grooves turn on the skin that is left', () => {
  const inside = (method?: 'halfcut' | 'vgroove') => { const r = run(wall({ board: 2 }, method && { method })).report; return [r.clearance.right, r.size[0]].map(v => +v!.toFixed(2)) }
  expect(inside()).toEqual([4, 61]); expect(inside('halfcut')).toEqual([5, 62]); expect(inside('vgroove')).toEqual([3, 60])
})

const specs: Spec[] = [
  { block: [100, 80, 30], board: 1.5, clearance: 1, insert: 10 },
  { block: [60, 60, 12], board: 0.5, clearance: 0.5, insert: 0 },
  { block: [160, 90, 60], board: 3, clearance: 2, insert: 15 },
  { block: [70, 150, 25], board: 0.4, clearance: 0.5, insert: 8 },
]
describe.each(TEMPLATES)('$name', ({ id, make }) => {
  test.each(specs)('fits block $block on $board mm board', spec => {
    const doc = make(spec), { sheet, plan, report } = run(doc)
    expect(sheet.loose).toEqual([])
    expect(sheet.idle).toEqual([])
    expect(sheet.parts.length).toBe(id === 'lidbox' ? (spec.insert ? 3 : 2) : id === 'traysleeve' ? 2 : 1)
    expect(plan.closing).toEqual([])
    // No line drawn twice: a cutter would run it twice
    const drawn = doc.segs.reduce((n, s) => n + dist(s.p, s.q), 0), unique = sheet.edges.reduce((n, e) => n + dist(sheet.pts[e.u], sheet.pts[e.v]), 0)
    expect(drawn).toBeCloseTo(unique, 1)
    expect(report.clashes).toEqual([])
    expect(report.blockHits).toEqual([])
    for (const v of Object.values(report.clearance)) if (v !== null) { expect(v).toBeGreaterThan(-0.01); expect(v).toBeLessThan(spec.clearance * 2 + spec.board + 2) }
    if (['mailer', 'lidbox', 'rte', 'ste'].includes(id)) expect(Object.values(report.clearance)).not.toContain(null)
  })
})

describe('palette', () => {
  const start = (): Doc => ({ ...emptyDoc(), board: 1, segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50])] })
  const place = (id: string, at: Pt, more = {}) => { const d = start(), s = buildSheet(d), item = ITEMS.find(i => i.id === id)!, r = shape(d, s, { id, w: item.w, h: item.h, turned: false, side: item.add?.side ?? 'inside', ...more }, at); let segs = d.segs; for (const c of r.cut) segs = punch(segs, buildSheet({ ...d, segs }), c); return run({ ...d, segs: [...segs, ...r.segs], marks: r.marks }) }
  const total = (r: ReturnType<typeof run>) => r.sheet.faces.filter(f => f.part >= 0).reduce((n, f) => n + f.area - f.holes.reduce((m, h) => m + Math.abs(h.reduce((s, i, k) => { const p = r.sheet.pts[i], q = r.sheet.pts[h[(k + 1) % h.length]]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2), 0), 0)
  test('a notch is trimmed out of the outline, a hole across a fold trims the fold', () => {
    const notch = place('notch', [30, 49]); expect(notch.sheet.loose).toEqual([]); expect(Math.abs(total(notch) - (5000 - Math.PI * 50))).toBeLessThan(1)
    const hole = place('hole', [60, 25], { w: 20, h: 20 }); expect(hole.sheet.loose).toEqual([]); expect(hole.sheet.idle).toEqual([]); expect(Math.abs(total(hole) - (5000 - Math.PI * 100))).toBeLessThan(2.5); expect(hole.plan.joints.length).toBe(1)
    const hang = place('hang', [30, 25]); expect(hang.sheet.loose).toEqual([]); expect(total(hang)).toBeCloseTo(4783, -1)
  })
  test('a tear strip crosses its panel, a seal wraps the edge', () => {
    const tear = place('tear', [80, 25]); expect(tear.sheet.faces.filter(f => f.tear).length).toBe(1); expect(tear.plan.packed).toBe(1); expect(tear.plan.stages.length).toBe(2)
    const seal = place('seal', [3, 25]); expect(seal.plan.layers.stray).toEqual([]); expect(seal.plan.joints.filter(j => j.patch >= 0).length).toBe(1)
  })
  test('every item lands without leaving loose ends', () => { for (const i of ITEMS) { const r = place(i.id, i.edge ? [30, 48] : [30, 25], { w: Math.min(i.w, 40) }); expect([i.id, r.sheet.loose.length, r.plan.layers.stray.length]).toEqual([i.id, 0, 0]) } })
  test('covering a panel keeps the margin', () => { const s = buildSheet(start()), c = coverPanel(s, s.parts[0].base, 'add', 3, {})!; expect(bounds(c.segs.map(x => x.p)).w).toBeCloseTo(54, 3) })
})

test('pieces added to a template follow it to a new size', () => {
  const make = TEMPLATES.find(t => t.id === 'mailer')!.make, spec = { block: [100, 80, 30] as [number, number, number], board: 1.5, clearance: 1, insert: 0 }, made = make(spec), s = buildSheet(made), base = s.parts[0].base, b = bounds(s.faces[base].loop.map(i => s.pts[i]))
  const full = coverPanel(s, base, 'add', 4, { t: 1 })!, small = shape(made, s, { id: 'magnet', w: 10, h: 10, turned: false, side: 'outside' }, [b.x0 + b.w / 4, b.cy])
  const doc = { ...made, segs: [...made.segs, ...full.segs, ...small.segs], marks: [...made.marks, ...full.marks, ...small.marks] }; const same = (d: Doc) => follows(d, made, run(d).plan.layers); expect(same(doc)).toBe(true)
  doc.segs = doc.segs.map((g, i) => (i === made.segs.findIndex(x => x.step === 6) ? { ...g, angle: 45 } : g)); expect(same(doc)).toBe(true)
  const out = carry(doc, made, make({ ...spec, block: [150, 80, 30] }))!, r = run(out), c = bounds(r.sheet.faces[r.sheet.parts[0].base].loop.map(i => r.sheet.pts[i])), [p, q] = r.plan.layers.patches
  expect(r.plan.layers.stray).toEqual([]); expect(bounds(p.outer).w).toBeCloseTo(c.w - 8, 3); expect(bounds(q.outer).w).toBeCloseTo(10, 3); expect(bounds(q.outer).cx).toBeCloseTo(c.x0 + c.w / 4, 3)
  expect(r.plan.joints.some(j => j.angle === 45)).toBe(true)
  expect(same({ ...made, segs: made.segs.map((g, i) => (i ? g : { ...g, p: [1, 1] as Pt })) })).toBe(false)
  const seal = shape(made, s, { id: 'seal', w: 20, h: 40, turned: false, side: 'outside' }, [55, -31]), sealed = { ...made, segs: [...made.segs, ...seal.segs], marks: [...made.marks, ...seal.marks] }; expect(same(sealed)).toBe(true)
  const wider = run(carry(sealed, made, make({ ...spec, block: [150, 80, 40] }))!); expect(wider.plan.layers.stray).toEqual([]); expect(wider.plan.layers.hinges.length).toBe(1)
})

test('a window drawn across a fold is an opening, not another part', () => {
  const doc = { ...emptyDoc(), segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50]), ...box(50, 20, 70, 30)] }, { sheet, plan } = run(doc)
  expect(sheet.parts.length).toBe(1); expect(plan.stages.length).toBe(1); expect(sheet.faces.filter(f => f.part < 0).length).toBe(2)
  // A piece with a fold of its own, drawn inside a panel, still counts
  expect(run({ ...emptyDoc(), segs: [...box(0, 0, 100, 100), line('valley', [80, 0], [80, 100]), ...box(20, 20, 60, 60), line('valley', [40, 20], [40, 60])] }).sheet.parts.length).toBe(2)
})

test('a tear strip leaves the openings it meets alone', () => {
  const doc = TEMPLATES.find(t => t.id === 'tray')!.make(SPEC), at: Pt = [30, 25]
  let sheet = buildSheet(doc); doc.segs = punch(doc.segs, sheet, shape(doc, sheet, { id: 'window', w: 40, h: 20, turned: false, side: 'inside' }, at).cut[0]); sheet = buildSheet(doc)
  const strip = shape(doc, sheet, { id: 'tear', w: 0, h: 8, turned: false, side: 'inside' }, [80, 25]); doc.segs.push(...strip.segs); doc.marks.push(...strip.marks)
  const after = run(doc); expect(after.sheet.parts.length).toBe(1); expect(after.report.clashes).toEqual([]); expect(strip.segs.length).toBe(4)
})

test.each(['window', 'hole', 'slot', 'hang', 'handle'])('a %s in the middle of any base panel makes no extra part and keeps the assembly', id => {
  const item = ITEMS.find(i => i.id === id)!
  for (const t of TEMPLATES) {
    const doc = t.make(SPEC), before = run(doc)
    for (const m of doc.marks.filter(m => m.type === 'base')) {
      const cut = shape(doc, before.sheet, { id, w: item.w, h: item.h, turned: false, side: 'inside' }, m.at).cut
      let segs = doc.segs; for (const c of cut) segs = punch(segs, buildSheet({ ...doc, segs }), c)
      const after = run({ ...doc, segs, marks: clearOfHoles(doc.marks, before.sheet, cut) })
      expect([t.id, after.sheet.parts.map(p => p.mark?.pos), after.plan.stages.length, after.report.clashes.length]).toEqual([t.id, before.sheet.parts.map(p => p.mark?.pos), before.plan.stages.length, before.report.clashes.length])
    }
  }
})

test('pieces stuck on top of each other keep their own labels', () => {
  const put = (doc: Doc, id: string, at: Pt, turned = false) => { const i = ITEMS.find(i => i.id === id)!, r = shape(doc, buildSheet(doc), { id, w: i.w, h: i.h, turned, side: 'inside' }, at); doc.segs.push(...r.segs); doc.marks.push(...r.marks) }
  const tell = (doc: Doc) => { const l = run(doc).plan.layers; return [l.stray, l.patches.map(p => `${p.material.name} ${Math.round(bounds(p.outer).w)}`)] }
  const on = (...ids: string[]) => { const doc = { ...emptyDoc(), segs: box(0, 0, 200, 100) }; for (const id of ids) put(doc, id, [100, 50]); return tell(doc) }
  expect(on('foam', 'magnet')).toEqual([[], ['Foam 40', 'Magnet 10']]); expect(on('magnet', 'foam')).toEqual([[], ['Magnet 10', 'Foam 40']]); expect(on('film', 'foam', 'magnet')).toEqual([[], ['Clear film 60', 'Foam 40', 'Magnet 10']])
  const cross = { ...emptyDoc(), segs: box(0, 0, 200, 100) }; put(cross, 'ribbon', [100, 50]); put(cross, 'dstape', [100, 50], true); expect(tell(cross)).toEqual([[], ['Ribbon 80', 'Double-sided tape 8']])
})

test('closing gaps leaves two creases drawn close together alone', () => {
  const segs = [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50]), line('valley', [60.8, 0], [60.8, 50])]
  expect(closeGaps(segs)).toEqual(segs)
})

test('a fold with a perforated stretch still folds, and two folds at an angle are reported', () => {
  const mixed = run({ ...emptyDoc(), board: 1, segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 20]), line('perf', [60, 20], [60, 30]), line('valley', [60, 30], [60, 50])] })
  expect(mixed.report.size.map(v => +v.toFixed(3))).toEqual([60.5, 50, 40.5]); expect(mixed.report.misfits).toEqual([])
  const bentTwice = run({ ...emptyDoc(), segs: [...box(0, 0, 100, 100), line('valley', [60, 0], [60, 60]), line('valley', [60, 60], [0, 60])] })
  expect(bentTwice.report.misfits.length).toBe(1)
})

test('a piece set into a peeled area rests on its floor', () => {
  for (const flip of [false, true]) {
    const peel = [...['peel'] as const].flatMap(k => box(30, 20, 70, 50).map(s => ({ ...s, kind: k }))), add = box(40, 25, 60, 45).map(s => ({ ...s, kind: 'add' as const }))
    const { plan, report } = run({ ...emptyDoc(), block: [80, 50, 10], segs: [...box(0, 0, 100, 70), ...(flip ? [...add, ...peel] : [...peel, ...add])], marks: [mark('peel', [35, 22], { t: 0.6 }), mark('add', [50, 35], { t: 0.6 })] })
    const p = plan.layers.pieces.find(p => p.kind === 'add')!; expect([+p.z0.toFixed(3), +p.z1.toFixed(3)]).toEqual([0.15, 0.75]); expect(report.blockHits).toEqual([])
  }
})

test('a panel torn off before folding is left out of the checks', () => {
  const doc = (step: number) => ({ ...emptyDoc(), board: 1, segs: [...box(0, 0, 100, 50), line('perf', [80, 0], [80, 50]), line('valley', [60, 0], [60, 50], { step: 2 })], marks: [mark('tear', [90, 25], { step })] })
  expect(run(doc(1)).report.size[2]).toBeCloseTo(20.5); expect(run(doc(9)).report.size[2]).toBeCloseTo(40.5)
})

test('a fold broken by a hole is edited as one', () => {
  const doc = { ...emptyDoc(), segs: [...box(0, 0, 100, 50), line('valley', [60, 0], [60, 50]), line('valley', [30, 0], [30, 50])] }, sheet = buildSheet(doc)
  const segs = punch(doc.segs, sheet, shape(doc, sheet, { id: 'hole', w: 8, h: 8, turned: false, side: 'inside' }, [60, 25]).cut[0]), pieces = segs.filter(s => s.kind === 'valley' && s.p[0] === 60)
  expect(pieces.length).toBe(2)
  for (const p of pieces) expect([...wholeFolds(buildSheet({ ...doc, segs }), new Set([p.id]))].sort()).toEqual(pieces.map(p => p.id).sort())
})

test('shallow cartons and sleeves get a whole glue flap', () => {
  for (const id of ['rte', 'ste', 'sleeve']) for (const board of [0.4, 1.5, 3]) for (const depth of [4, 8, 12, 15, 20]) {
    const { sheet, report } = run(template(id, { block: [75, depth, 150], board })); expect([id, board, depth, sheet.parts.length, report.clashes.length]).toEqual([id, board, depth, 1, 0])
  }
})

test('an insert always has a rim and never stands taller than the box', () => {
  for (const board of [0.4, 1.5, 3, 7]) for (const insert of [1, 3, 8, 12]) for (const height of [2, 5, 8, 30]) {
    const spec = { block: [100, 80, height] as [number, number, number], board, insert }, { report } = run(template('lidbox', spec)), bare = run(template('lidbox', { ...spec, insert: 0 })).report
    expect([board, insert, height, report.clashes.length, report.blockHits.length]).toEqual([board, insert, height, bare.clashes.length, bare.blockHits.length])
  }
})

test('every template gives the block the same room on opposite sides', () => {
  for (const t of TEMPLATES) for (const board of [0.4, 1.5, 7]) { const c = run(t.make({ ...SPEC, board })).report.clearance; for (const [a, b] of [['left', 'right'], ['front', 'back']] as const) if (c[a] !== null && c[b] !== null) expect([t.id, board, +(c[a]! - c[b]!).toFixed(2) + 0]).toEqual([t.id, board, 0]) }
})

test('covers and strips keep their material when a template shrinks', () => {
  for (const id of ['tray', 'mailer', 'lidbox', 'sleeve']) {
    const made = template(id), sheet = buildSheet(made)
    for (const f of sheet.faces) {
      const c = coverPanel(sheet, f.id, 'add', 0, { material: 'Paper', side: 'outside' }); if (f.part < 0 || !c) continue
      for (const height of [8, 14, 20, 60]) { const doc = carry({ ...made, segs: [...made.segs, ...c.segs], marks: [...made.marks, ...c.marks] }, made, template(id, { block: [100, 80, height] })); if (doc) expect([id, f.id, height, run(doc).plan.layers.patches.map(p => p.material.name)]).toEqual([id, f.id, height, ['Paper']]) }
    }
  }
})

test('resizing a template keeps assembly settings, perforations and removed glue marks', () => {
  const made = template('lidbox'), lid = made.marks.filter(m => m.type === 'base')[1], fold = made.segs.find(s => s.kind === 'valley')!, glue = made.marks.find(m => m.type === 'glue')!
  const doc = { ...made, segs: made.segs.map(s => (s === fold ? { id: s.id, kind: 'perf' as const, p: s.p, q: s.q } : s)), marks: made.marks.filter(m => m !== glue).map(m => (m === lid ? { ...m, pos: [lid.pos![0], lid.pos![1], lid.pos![2] + 20] as [number, number, number], via: 'x' as const } : m)) }
  const next = template('lidbox', { block: [120, 80, 40] }), got = carry(doc, made, next)!, now = got.marks.filter(m => m.type === 'base')[1], plain = next.marks.filter(m => m.type === 'base')[1]
  expect([now.via, now.pos![2] - plain.pos![2], now.rot]).toEqual(['x', 20, plain.rot]); expect(got.segs.filter(s => s.kind === 'perf').length).toBe(1); expect(got.marks.length).toBe(next.marks.length - 1)
  expect(carry(made, made, next)).toEqual({ ...next, grain: undefined })
})

test.each(['mirror-x', 'mirror-y', 'rotate'] as const)('%s keeps every template closed round its block', way => {
  for (const t of TEMPLATES) for (const insert of [0, 12]) {
    const doc = { ...t.make({ ...SPEC, insert }), grain: 0 }, a = run(doc), all = new Set([...doc.segs, ...doc.marks].map(x => x.id)), next = flip(doc, a.sheet, all, way), b = run(next), size = (r: typeof a) => r.report.size.map(v => +v.toFixed(2)), c = (r: typeof a) => Object.values(r.report.clearance).map(v => (v === null ? null : +v.toFixed(2) + 0))
    const [l, r, f, k, bot, top] = c(a), want = way === 'mirror-x' ? [r, l, f, k, bot, top] : way === 'mirror-y' ? [l, r, k, f, bot, top] : [k, f, l, r, bot, top], [w, d, h] = size(a)
    expect([t.id, c(b), size(b), b.report.clashes.length, b.report.blockHits.length, next.grain]).toEqual([t.id, want, way === 'rotate' ? [d, w, h] : [w, d, h], 0, 0, way === 'rotate' ? 90 : 0])
  }
})

test('walls and a lid grown from a base panel fit the block exactly', () => {
  for (const board of [0.4, 1.5, 3, 7]) {
    let doc: Doc = { ...emptyDoc(), board, block: [100, 80, 30] }; const base = basePanel(doc); doc = { ...doc, ...base }
    const grow = (ids: number[]) => { const sheet = buildSheet(doc), set = new Set(ids), r = addPanels(doc, sheet, set, suggest(doc, sheet, freeEdges(doc, sheet, set)[0])); doc = r.doc; expect(r.skipped).toBe(0); return r.ends }
    const round = (r: ReturnType<typeof run>['report']) => [Object.values(r.clearance).map(v => (v === null ? null : +v.toFixed(2) + 0)), r.clashes.length, r.blockHits.length]
    const ends = grow(base.segs.map(s => s.id)), tray = run(doc); expect(tray.sheet.loose).toEqual([]); expect(tray.sheet.faces.length).toBe(5); expect(round(tray.report)).toEqual([[1, 1, 1, 1, 0, null], 0, 0])
    const back = doc.segs.filter(s => ends.includes(s.id)).sort((a, b) => b.p[1] - a.p[1])[0]; grow([back.id])
    const closed = run(doc); expect(closed.sheet.loose).toEqual([]); expect(closed.sheet.idle).toEqual([]); expect(round(closed.report)).toEqual([[1, 1, 1, 1, 0, 1], 0, 0]); expect(closed.report.size[1]).toBeCloseTo(82 + 2 * board)
  }
})

test('panels are not grown over board that is already there', () => {
  const doc = { ...emptyDoc(), segs: [...box(0, 0, 60, 60), ...box(80, 0, 140, 60)] }, r = addPanels(doc, buildSheet(doc), new Set([doc.segs[1].id, doc.segs[0].id]), 30)
  expect([r.ends.length, r.skipped]).toEqual([1, 1]); expect(freeEdges({ ...doc, segs: [...doc.segs, line('cut', [30, 0], [30, 60])] }, buildSheet({ ...doc, segs: [...doc.segs, line('cut', [30, 0], [30, 60])] }), new Set(doc.segs.map(s => s.id))).length).toBe(10) // the cut makes two panels of one
})

test('walls leave the room the base was made with', () => {
  const doc: Doc = { ...emptyDoc(), board: 3 }, base = basePanel(doc, 4), d = { ...doc, ...base }, sheet = buildSheet(d)
  expect(suggest(d, sheet, freeEdges(d, sheet, new Set([base.segs[0].id]))[0])).toBeCloseTo(30 + 4 + 1.5)
})

test('the size between walls and the advice when a block does not fit match the fit check', () => {
  for (const board of [0.4, 1.5, 3]) for (const method of [undefined, 'halfcut', 'vgroove'] as const) {
    const tray = (w: number): Doc => { const s = plate('cut', [w / 2, 41.5], w, 83), d: Doc = { ...emptyDoc(), board, block: [100, 60, 30], segs: s, marks: [mark('base', [w / 2, 41.5])] }, r = addPanels(d, buildSheet(d), new Set(s.map(x => x.id)), 32).doc; return { ...r, segs: r.segs.map(x => (x.kind === 'valley' && method ? { ...x, method } : x)) } }
    const small = run(tray(100)), c = small.report.clearance, gap = between(small.sheet, small.plan, small.sheet.parts[0].base); expect(gap.w! - 100).toBeCloseTo(c.left! + c.right!); expect(gap.h! - 60).toBeCloseTo(c.front! + c.back!)
    const a = fitAdvice(c.left, c.right, 1); if (method === 'halfcut') { expect(a).toBeNull(); continue }
    const fixed = run(tray(100 + (a as { grow: number }).grow)).report; expect([fixed.clearance.left, fixed.clearance.right].map(v => +v!.toFixed(3))).toEqual([1, 1]); expect(fixed.blockHits).toEqual([])
  }
  expect(fitAdvice(-1, 5, 1)).toEqual({ shift: 3 }); expect(fitAdvice(null, -1, 1)).toBeNull()
})

test.each(['mirror-x', 'mirror-y', 'rotate'] as const)('%s keeps seals and nested blanks whole', way => {
  const box2 = template('lidbox'), sheet = buildSheet(box2), edge = bounds(sheet.parts[0].faces.flatMap(f => sheet.faces[f].loop.map(i => sheet.pts[i]))).x1, r = shape(box2, sheet, { id: 'seal', w: 20, h: 40, turned: false, side: 'outside' }, [edge - 1, 43])
  const doc = { ...box2, segs: [...box2.segs, ...r.segs], marks: [...box2.marks, ...r.marks] }, tell = (d: Doc) => { const l = run(d).plan.layers; return [l.stray, l.patches.map(p => [p.material.name, Math.round(p.area)])] }
  expect(r.segs.length).toBe(5)
  for (const ids of [new Set([...r.segs, ...r.marks].map(x => x.id)), new Set([...doc.segs, ...doc.marks].map(x => x.id))]) { const d = flip(doc, buildSheet(doc), ids, way); expect(ids.size > 10 ? tell(d) : run(d).plan.layers.patches.length + run(d).sheet.loose.length).toEqual(ids.size > 10 ? tell(doc) : 1) }
  const l = (dx: number, dy: number, k: number) => ([[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]] as Pt[]).map(([x, y]): Pt => [dx + k * x, dy + k * y]).map((p, i, a) => line('cut', p, a[(i + 1) % 6])), nested = { ...emptyDoc(), segs: [...l(0, 0, 1), ...l(130, 130, -1)] }
  const s = run(flip(nested, buildSheet(nested), new Set(nested.segs.map(x => x.id)), way)).sheet; expect([s.parts.length, s.loose.length, s.faces.map(f => Math.round(f.area))]).toEqual([2, 0, [3600, 3600]])
})

test('closing gaps still mends loose corners next to a fold', () => {
  const doc = { ...emptyDoc(), segs: [line('cut', [0, 0], [50, 0]), line('cut', [50.07, 0.08], [100, 0]), line('cut', [100, 0], [100, 60]), line('cut', [100, 60], [0, 60]), line('cut', [0, 60], [0, 0]), line('valley', [50, 0], [50, 60])] }, s = buildSheet({ ...doc, segs: closeGaps(doc.segs) })
  expect([s.faces.length, s.loose.length, s.idle.length]).toEqual([2, 0, 0])
})

test('a page border around a card with a window on its fold leaves the card a part', () => {
  const card = [...box(0, 0, 100, 60), line('valley', [50, 0], [50, 60]), ...box(40, 20, 60, 40)], { sheet } = run({ ...emptyDoc(), segs: [...box(-50, -45, 150, 105), ...card] })
  expect(sheet.parts.map(p => p.faces.map(f => sheet.faces[f].area))).toEqual([[2800, 2800]])
})

test('the label of a frame stays on its rim when the template grows', () => {
  const made = template('tray'), [x, y] = made.marks.find(m => m.type === 'base')!.at, frame = [...plate('add', [x, y], 90, 70), ...plate('add', [x, y], 70, 50)], doc = { ...made, segs: [...made.segs, ...frame], marks: [...made.marks, mark('add', [x - 40, y], { material: 'Foam', t: 3 })] }
  const p = run(carry(doc, made, template('tray', { block: [200, 160, 30] }))!).plan.layers.patches; expect(p.map(p => [p.material.name, p.holes.length])).toEqual([['Foam', 1]])
})

test('walls: one per panel along a long edge, none across each other, and the base stays the base', () => {
  const grow = (segs: ReturnType<typeof line>[], pick: (s: ReturnType<typeof line>) => boolean, length: number, block: [number, number, number] = [40, 40, 30]) => { const doc: Doc = { ...emptyDoc(), block, segs }, r = addPanels(doc, buildSheet(doc), new Set(segs.filter(pick).map(s => s.id)), length); return { ...r, ...run(r.doc) } }
  const strip = [...box(0, 0, 120, 60), line('valley', [30, 0], [30, 60]), line('valley', [90, 0], [90, 60])], a = grow(strip, s => s === strip[2], 30)
  expect([a.ends.length, a.skipped, a.sheet.faces.length, a.sheet.loose.length, a.sheet.idle.length]).toEqual([3, 0, 6, 0, 0]); expect(a.sheet.faces[a.sheet.parts[0].base].area).toBeCloseTo(3600)
  const hole = box(50, 40, 100, 90), w = grow([...box(0, 0, 150, 130), ...hole], s => hole.includes(s), 31.75); expect(w.ends.length + w.skipped).toBe(4); expect(w.ends.length).toBe(1); expect([w.sheet.parts.length, w.sheet.loose.length, w.report.clashes.length]).toEqual([1, 0, 0])
  const flaps = grow([...box(0, 0, 150, 130), ...hole], s => hole.includes(s), 20); expect(flaps.sheet.parts.length).toBe(1); expect(flaps.sheet.loose).toEqual([])
  const tall = box(0, 0, 63.5, 63.5), t = grow(tall, () => true, 151.75, [60, 60, 150]); expect(Object.values(t.report.clearance).slice(0, 4).map(v => +v!.toFixed(2))).toEqual([1, 1, 1, 1]); expect(t.report.size[2]).toBeCloseTo(152.5)
  const d: Doc = { ...emptyDoc(), board: 0.4, block: [58, 11, 29] }, base = { ...d, ...basePanel(d, 0) }, s = buildSheet(base); expect(suggest(base, s, freeEdges(base, s, new Set(base.segs.map(x => x.id)))[0])).toBeCloseTo(29.2)
})

test('typed lengths are read in the units people use', () => {
  for (const [raw, v] of [['42', 42], ['12,5', 12.5], ['4.2 cm', 42], ['10cm', 100], ['4in', 101.6], ['4"', 101.6], ['5 1/2 in', 139.7], ['1/2 in', 12.7], ['-3', -3]] as const) expect(readLength(raw)).toBeCloseTo(v, 6)
  for (const raw of ['', 'wide', '4 kg', '1/0', '3x4']) expect(readLength(raw)).toBeNull()
  expect(readLength('90°', '°')).toBe(90); expect(readLength('0.6 kg', 'g')).toBe(600); expect(readLength('5 in', '°')).toBeNull()
})

test('strength compares boards and says when it cannot judge', () => {
  const run = (id: string, material: string, board: number, load = { g: 600, stack: 10 }) => { const doc = { ...TEMPLATES.find(t => t.id === id)!.make({ block: [150, 95, 42], board, clearance: 1, insert: 0, material }), load }, s = buildSheet(doc); return strength(doc, s, inspect(doc, s, planOf(doc, s)), 32) }
  const m = run('mailer', 'E-flute', 1.5), b = m.boards.find(x => x.name === 'B-flute')!
  expect(m.refuse).toBeNull(); expect(m.carries).toBeCloseTo(9 * 0.632, 6); expect(b.stack).toBeCloseTo(Math.SQRT2, 6); expect(b.floor).toBeCloseTo(4, 6); expect(m.weakest.map(w => w.side)).toEqual(['back', 'bottom', 'top'])
  expect(run('tray', 'E-flute', 1.5).refuse).toMatch(/open/); expect(run('sleeve', 'E-flute', 1.5).refuse).toMatch(/open/); expect(run('mailer', 'Folding carton', 0.4).refuse).toMatch(/corrugated/); expect(run('mailer', 'E-flute', 1.5, { g: 600, stack: 1 }).carries).toBeNull()
})

test('padding lifts the product and leaves the rest of its room alone', () => {
  for (const t of TEMPLATES) { const at = (pad?: number) => { const d = t.make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 12, pad }), s = buildSheet(d); return { r: inspect(d, s, planOf(d, s)), d } }, a = at(), b = at(6); expect(b.d.block).toEqual([100, 80, 30]); expect(b.r.clashes).toEqual(a.r.clashes); expect(b.r.blockHits).toEqual([]); if (a.r.clearance.bottom !== null) expect(b.r.clearance.bottom! - a.r.clearance.bottom).toBeCloseTo(6, 1); if (a.r.clearance.top !== null) expect(b.r.clearance.top).toBeCloseTo(a.r.clearance.top!, 1) }
})

test('glue flaps and tucks get their own length and shape, on a hexagon too', () => {
  const sides = (n: number, r: number): Doc => { const p = Array.from({ length: n }, (_, i): Pt => [r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n)]); return { ...emptyDoc(), segs: p.map((q, i) => ({ id: newId(), kind: 'cut' as const, p: q, q: p[(i + 1) % n] })) } }
  const doc = sides(6, 60), walls = addPanels(doc, buildSheet(doc), new Set(doc.segs.map(s => s.id)), 30); expect(walls.ends.length).toBe(6)
  const s = buildSheet(walls.doc), side = walls.doc.segs.find(x => x.kind === 'cut' && freeEdges(walls.doc, s, new Set([x.id])).some(e => guess(s, e) === 'glue'))!, e = freeEdges(walls.doc, s, new Set([side.id]))[0]
  expect(suggest(walls.doc, s, e, 'glue')).toBe(15)
  const flap = addPanels(walls.doc, s, new Set([side.id]), 10, 'glue'); expect(flap.ends.length).toBe(1); expect(buildSheet(flap.doc).faces.filter(f => f.glue).length).toBe(1)
})

test('overlapping, reversed cuts leave ordered gaps and preserve the first segment ID', () => {
  const cuts = [line('cut', [8, 0], [6, 0]), line('cut', [5, 0], [7, 0]), line('cut', [2, 0], [3, 0])]
  for (const kind of ['valley', 'cut'] as const) {
    const target = line(kind, [0, 0], [10, 0])
    const segs = [...cuts, target]
    const result = kind === 'cut' ? trimCuts(segs, buildSheet(emptyDoc())) : cutsOverFolds(segs)
    const pieces = result.slice(cuts.length)
    expect(pieces.map(s => [s.p, s.q])).toEqual([[[0, 0], [2, 0]], [[3, 0], [5, 0]], [[8, 0], [10, 0]]])
    expect(pieces[0].id).toBe(target.id)
    expect(new Set(result.map(s => s.id)).size).toBe(result.length)
  }
})

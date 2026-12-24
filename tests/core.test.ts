import { describe, expect, test } from 'vitest'
import { inspect, planFold } from '../src/core/fold'
import { buildSheet, closeGaps, splitAtCrossings } from '../src/core/sheet'
import { TEMPLATES, type Spec } from '../src/core/templates'
import { dist, emptyDoc, newId, type Doc, type Kind, type Pt } from '../src/core/types'

export const line = (kind: Kind, p: Pt, q: Pt, more = {}) => ({ id: newId(), kind, p, q, ...more })
export const box = (x0: number, y0: number, x1: number, y1: number) => [line('cut', [x0, y0], [x1, y0]), line('cut', [x1, y0], [x1, y1]), line('cut', [x1, y1], [x0, y1]), line('cut', [x0, y1], [x0, y0])]
const run = (doc: Doc) => { const sheet = buildSheet(doc), plan = planFold(sheet); return { sheet, plan, report: inspect(doc, sheet, plan) } }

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

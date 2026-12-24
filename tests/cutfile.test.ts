import { expect, test } from 'vitest'
import { readDxf, writeDxf, writeSvg } from '../src/core/cutfile'
import { inspect, plan as planOf } from '../src/core/fold'
import { interpret } from '../src/core/interpret'
import { layOut, perSheet, production } from '../src/core/production'
import { buildSheet, trimCuts } from '../src/core/sheet'
import { plate, shape } from '../src/core/extras'
import { TEMPLATES } from '../src/core/templates'
import { bounds, emptyDoc, flatten, newId, type Doc, type Pt } from '../src/core/types'

const box = (id = 'mailer', board = 1.5) => TEMPLATES.find(t => t.id === id)!.make({ block: [100, 80, 30], board, clearance: 1, insert: 0 })
const dressed = (): Doc => { const d = box(), s = buildSheet(d), at = d.marks[0].at; for (const [dy, id] of [[-25, 'strip'], [25, 'strip'], [0, 'sticker']] as const) { const r = shape(d, s, { id, w: 60, h: 12, turned: false, side: 'inside' }, [at[0], at[1] + dy]); d.segs.push(...r.segs); d.marks.push(...r.marks) } d.segs.find(x => x.kind === 'valley')!.method = 'halfcut'; return d }
const tell = (d: Doc) => { const s = buildSheet(d), p = planOf(d, s), r = inspect(d, s, p); return { faces: s.faces.length, size: r.size.map(v => +v.toFixed(2)), stages: p.stages, patches: p.layers.patches.map(q => [q.material.name, +q.t.toFixed(2), Math.round(q.area)]), stray: p.layers.stray, board: d.board, block: d.block, half: p.joints.filter(j => j.method).length, clashes: r.clashes.length } }

test.each(TEMPLATES)('DXF of $name comes back the same', ({ id }) => { const d = box(id), r = interpret(readDxf(writeDxf(d, planOf(d, buildSheet(d)).layers))); expect(r.warnings).toEqual([]); expect(tell(r.doc)).toEqual(tell(d)) })

test('glued-on pieces are laid out on their own layer, never cut into the board', () => {
  const d = dressed(), l = planOf(d, buildSheet(d)).layers, dxf = writeDxf(d, l), raw = readDxf(dxf), len = (layer: string) => raw.strokes.filter(s => s.layer === layer).reduce((n, s) => n + s.pieces.reduce((m, p) => m + Math.hypot(p[0][0] - p.at(-1)![0], p[0][1] - p.at(-1)![1]), 0), 0)
  expect(len('CUT')).toBeCloseTo(d.segs.filter(s => s.kind === 'cut').reduce((n, s) => n + Math.hypot(s.p[0] - s.q[0], s.p[1] - s.q[1]), 0), 1)
  expect(len('EXTRA_E_FLUTE')).toBeCloseTo(4 * (60 + 12), 1); expect(raw.strokes.some(s => s.layer === 'EXTRA_STICKER')).toBe(true); expect(raw.strokes.some(s => s.layer === 'HALFCUT_VALLEY')).toBe(true)
  const low = bounds(d.segs.flatMap(s => [s.p, s.q])).y0; expect(raw.strokes.filter(s => s.layer.startsWith('EXTRA')).every(s => s.pieces.flat().every(p => p[1] < low - 10))).toBe(true)
  expect(tell(interpret(raw).doc)).toEqual(tell(d)); expect(writeSvg(d, l)).toContain('<g id="EXTRA_STICKER"')
})

test('DXF from elsewhere: inches, bulges, arcs, blocks, dashed layers', () => {
  const dxf = (e: string) => `0\nSECTION\n2\nHEADER\n9\n$INSUNITS\n70\n1\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nLTYPE\n2\nDASHED\n49\n0.2\n49\n-0.1\n0\nLAYER\n2\nfoo\n62\n7\n6\nDASHED\n0\nLAYER\n2\nhidden\n62\n-1\n0\nENDSEC\n0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nB\n10\n0\n20\n0\n0\nLINE\n8\nfoo\n10\n2\n20\n0\n11\n2\n21\n1\n0\nENDBLK\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${e}\n0\nENDSEC\n0\nEOF\n`.trim()
  const raw = readDxf(dxf('0\nLWPOLYLINE\n8\n0\n70\n1\n10\n0\n20\n0\n10\n4\n20\n0\n42\n1\n10\n4\n20\n1\n10\n0\n20\n1\n0\nINSERT\n2\nB\n10\n0\n20\n0\n0\nLINE\n8\nhidden\n10\n0\n20\n0\n11\n9\n21\n9\n0\nARC\n8\n0\n10\n1\n20\n0.5\n40\n0.25\n50\n0\n51\n360')), r = interpret(raw), s = buildSheet(r.doc)
  expect(s.loose).toEqual([]); expect(s.parts.length).toBe(1); expect(s.parts[0].faces.length).toBe(2); expect(r.styles.map(x => x.role).sort()).toEqual(['cut', 'valley'])
  expect(bounds(s.pts).x1).toBeCloseTo(4.5 * 25.4, 1)
  expect(() => readDxf('hello\nworld')).toThrow()
})

test('cut list, weight and sheets', () => {
  const d = dressed(), s = buildSheet(d), l = planOf(d, s).layers, p = production(d, s, l)
  expect(p.rows.map(r => [r.what, r.material, r.count])).toEqual([['Box', 'E-flute', 1], ['Added', 'E-flute', 2], ['Added', 'Sticker', 1]])
  expect(p.rows[1].weight).toBeCloseTo(2 * 6 * 1.2 * 0.15 * 0.29, 2) // two strips, 6 x 1.2 x 0.15 cm at 0.29 g/cm³
  expect(perSheet({ w: 240, h: 250 }, { w: 1000, h: 700 }, 5, false)).toBe(8); expect(perSheet({ w: 240, h: 340 }, { w: 1000, h: 700 }, 5, true)).toBe(8); expect(perSheet({ w: 2000, h: 9 }, { w: 1000, h: 700 }, 5, false)).toBe(0)
  const out = layOut(d, l.patches, 100); expect(out.length).toBe(3); expect(new Set(out.map(o => `${o.at}`)).size).toBe(3)
})

test('a curved crease stays a flat crease through DXF, and a straight one drawn with handles folds', () => {
  const doc = { ...emptyDoc(), segs: [...plate('cut', [50, 25], 100, 50), { id: newId(), kind: 'valley' as const, p: [60, 0] as Pt, q: [60, 50] as Pt, c: [[75, 15], [75, 35]] as [Pt, Pt] }] }, size = (d: Doc) => tell(d).size
  const back = interpret(readDxf(writeDxf(doc, planOf(doc, buildSheet(doc)).layers))), folds = back.doc.segs.filter(s => s.kind === 'valley')
  expect(size(doc)).toEqual([100, 50, 1.5]); expect(size(back.doc)).toEqual([100, 50, 1.5]); expect(folds.every(s => s.c)).toBe(true); expect(back.doc.segs.some(s => s.kind === 'perf')).toBe(false)
  const far = Math.max(...folds.flatMap(s => flatten(s)).map(p => p[0])); expect(far).toBeCloseTo(71.25, 1)
  const straight = interpret({ strokes: [{ color: '#0000ff', dash: [3, 1.5], layer: '', pieces: [[[60, 0], [60, 10], [60, 40], [60, 50]]] }], texts: [] }); expect(straight.warnings).toEqual([]); expect(straight.doc.segs[0].c).toBeUndefined()
})

test('a fold drawn over a cut is creased, not cut', () => {
  const fold = { id: newId(), kind: 'valley' as const, p: [60, 0] as Pt, q: [60, 50] as Pt }, doc = { ...emptyDoc(), segs: [...plate('cut', [30, 25], 60, 50), ...plate('cut', [90, 30], 60, 60), fold] }, sheet = buildSheet(doc), layers = planOf(doc, sheet).layers
  const raw = readDxf(writeDxf(doc, layers)), on = (l: string) => raw.strokes.filter(s => s.layer === l).flatMap(s => s.pieces).filter(p => p.every(q => q[0] === 60)).map(p => p.map(q => q[1]).sort((a, b) => a - b))
  expect(on('CUT')).toEqual([[50, 60]]); expect(on('CREASE_VALLEY')).toEqual([[0, 50]]); expect(production(doc, sheet, layers).cut).toBeCloseTo(60 + 60 + 50 + 60 + 60 + 60 + 10)
  for (const t of TEMPLATES) { const d = t.make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 12 }); expect(trimCuts(d.segs, buildSheet(d))).toEqual(d.segs) }
})

test("a seal's fold is a position mark, not a crease in the board", () => {
  const doc = box(), sheet = buildSheet(doc), seal = shape(doc, sheet, { id: 'seal', w: 20, h: 40, turned: false, side: 'outside' }, [55, -31]), layers = (d: Doc) => planOf(d, buildSheet(d)).layers
  const plain = production(doc, sheet, layers(doc)).fold; doc.segs.push(...seal.segs.map(s => (s.kind === 'valley' ? { ...s, step: 8 } : s))); doc.marks.push(...seal.marks)
  const raw = readDxf(writeDxf(doc, layers(doc))), count = (l: string) => raw.strokes.filter(s => s.layer === l).length
  expect(count('CREASE_VALLEY')).toBe(box().segs.filter(s => s.kind === 'valley').length); expect(count('PLACEMENT_VALLEY')).toBe(1); expect(production(doc, buildSheet(doc), layers(doc)).fold).toBeCloseTo(plain)
  expect(tell(interpret(raw).doc)).toEqual(tell(doc)); expect(writeSvg(doc, layers(doc))).toContain('id="PLACEMENT_VALLEY"')
})

test('DXF entities mirrored in CAD land where they were drawn, and print layouts are skipped', () => {
  const dxf = (...e: (string | number)[]) => readDxf(['0', 'SECTION', '2', 'ENTITIES', ...e, '0', 'ENDSEC', '0', 'EOF'].join('\n')).strokes.flatMap(s => s.pieces).map(p => [p[0], p[p.length - 1]].map(q => q.map(v => Math.round(v * 100) / 100 + 0)))
  expect(dxf(0, 'ARC', 8, 0, 10, -50, 20, 20, 40, 10, 50, 0, 51, 90, 230, -1)).toEqual([[[40, 20], [50, 30]]])
  expect(dxf(0, 'LWPOLYLINE', 8, 0, 70, 0, 10, -10, 20, 0, 10, -30, 20, 5, 230, -1)).toEqual([[[10, 0], [30, 5]]])
  expect(dxf(0, 'ELLIPSE', 8, 0, 10, 0, 20, 0, 11, 20, 21, 0, 40, 0.5, 41, 0, 42, Math.PI / 2, 230, -1)).toEqual([[[20, 0], [0, -10]]])
  expect(dxf(0, 'LINE', 8, 0, 67, 1, 10, 0, 20, 0, 11, 9, 21, 9, 0, 'LINE', 8, 0, 10, 1, 20, 1, 11, 2, 21, 2)).toEqual([[[1, 1], [2, 2]]])
})

test('an S-shaped crease stays flat through DXF', () => {
  for (const c of [[[20, 20], [40, -20]], [[10, 30], [55, -8]]] as [Pt, Pt][]) {
    const doc = { ...emptyDoc(), segs: [...plate('cut', [30, 0], 60, 120), { id: newId(), kind: 'valley' as const, p: [0, 0] as Pt, q: [60, 0] as Pt, c }] }, back = interpret(readDxf(writeDxf(doc, planOf(doc, buildSheet(doc)).layers))).doc
    expect(back.segs.filter(s => s.kind === 'valley').every(s => s.c)).toBe(true); expect(tell(back).size).toEqual([60, 120, 1.5])
  }
})

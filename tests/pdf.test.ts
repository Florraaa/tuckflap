import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { PDFDocument, cmyk, rgb, StandardFonts } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, test } from 'vitest'
import { inspect, plan as planOf } from '../src/core/fold'
import { classify, interpret } from '../src/core/interpret'
import { readPdf } from '../src/core/pdf-read'
import { unprintable, writePdf } from '../src/core/pdf-write'
import { buildSheet } from '../src/core/sheet'
import { TEMPLATES } from '../src/core/templates'
import { newId, pt, type Doc, type Kind, type Pt, type Seg } from '../src/core/types'

const read = async (data: Uint8Array) => readPdf(await pdfjs.getDocument({ data, verbosity: 0 }).promise, pdfjs.OPS)
const summary = (doc: Doc) => {
  const sheet = buildSheet(doc), plan = planOf(doc, sheet), r = inspect(doc, sheet, plan), n = (v: number | null) => (v === null ? null : Math.round(v * 100 + 0.01) / 100 + 0) // nudge: exact halves round alike
  return { faces: sheet.faces.length, stages: plan.stages, joints: plan.joints.map(j => `${j.sign * j.angle}#${j.step}`).sort(), glue: sheet.faces.filter(f => f.glue).length, size: r.size.map(n), clear: Object.values(r.clearance).map(n), clashes: r.clashes.length, hits: r.blockHits.length, board: doc.board, block: doc.block, blockPos: doc.blockPos.map(n) }
}

test.each(TEMPLATES)('$name survives save and reopen', async ({ id, make }) => {
  for (const board of [0.4, 1.5, 3]) {
    const doc = make({ block: [100, 80, 30], board, clearance: 1, insert: 12 }), bytes = await writePdf(doc, id)
    if (board === 1.5) { mkdirSync('test-results', { recursive: true }); writeFileSync(`test-results/${id}.pdf`, bytes) }
    const back = interpret(await read(bytes))
    expect(back.warnings).toEqual([])
    expect(back.styles.some(s => s.unsure)).toBe(false)
    expect(summary(back.doc)).toEqual(summary(doc))
  }
})

test('add-ons, peels, tears, names, materials and fold methods survive save and reopen', async () => {
  const doc = TEMPLATES.find(t => t.id === 'mailer')!.make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), base = doc.marks[0].at, id = newId
  const rect = (kind: Kind, x0: number, y0: number, x1: number, y1: number): Seg[] => ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map((p, i, a) => ({ id: id(), kind, p, q: a[(i + 1) % 4] }))
  const [x, y] = base
  doc.segs.push(...rect('add', x - 30, y - 10, x + 30, y + 10), ...rect('add', x - 30, y + 10, x + 30, y + 22), ...rect('peel', x - 30, y - 34, x + 30, y - 20))
  doc.segs.find(s => s.kind === 'valley')!.method = 'halfcut'
  doc.marks.push({ id: id(), type: 'add', at: [x, y], t: 2, material: 'Greyboard', side: 'inside', step: 7 }, { id: id(), type: 'add', at: [x, y + 16], t: 0.15, material: 'Double-sided tape', side: 'outside' }, { id: id(), type: 'peel', at: [x, y - 27], t: 0.8, side: 'outside' },
    { id: id(), type: 'name', at: [x + 35, y + 30], text: 'Floor' }, { id: id(), type: 'tear', at: [x, y + 80], step: 9 })
  Object.assign(doc, { material: 'E-flute', grain: 90 }); Object.assign(doc.marks[0], { step: 3 })
  const back = interpret(await read(await writePdf(doc, 'layers')))
  const tell = (d: Doc) => { const s = buildSheet(d), p = planOf(d, s); return { patches: p.layers.patches.map(q => [q.kind, q.t, q.side, q.material.name, q.step, Math.round(q.area)]), stray: p.layers.stray, names: s.faces.map(f => f.name).filter(Boolean), tear: s.faces.filter(f => f.tear).map(f => f.tear!.step), stages: p.stages, methods: p.joints.map(j => j.method).filter(Boolean), board: [d.board, d.material, d.grain] } }
  expect(back.warnings).toEqual([]); expect(tell(doc).patches.length).toBe(3); expect(tell(back.doc)).toEqual(tell(doc)); expect(summary(back.doc)).toEqual(summary(doc))
})

test('reads a drawing made elsewhere: black-only dashes, CMYK, labels, scaled groups', async () => {
  const pdf = await PDFDocument.create(), p = pdf.addPage([600, 600]), f = await pdf.embedFont(StandardFonts.Helvetica), at = (x: number, y: number) => ({ x: pt(x), y: pt(y) })
  p.drawRectangle({ ...at(10, 10), width: pt(100), height: pt(40), borderColor: cmyk(0, 0, 0, 1), borderWidth: 1 })
  p.drawLine({ start: at(50, 10), end: at(50, 50), dashArray: [12, 6], color: rgb(0, 0, 0) })
  p.drawLine({ start: at(80, 10), end: at(80, 50), dashArray: [12, 3, 2, 3], color: rgb(0, 0, 0) })
  p.drawLine({ start: at(0, 5), end: at(120, 5), color: rgb(0.7, 0.7, 0.7) })
  p.drawText('45°', { ...at(51, 30), size: 8, font: f }); p.drawText('BOARD 2 mm', { ...at(10, 80), size: 8, font: f }); p.drawText('BASE', { ...at(20, 30), size: 8, font: f }); p.drawText('Base tray', { ...at(10, 90), size: 8, font: f }); p.drawText('Add glue here', { ...at(30, 40), size: 8, font: f }); p.drawText('My product', { ...at(10, 100), size: 8, font: f })
  const r = interpret(await read(await pdf.save())), sheet = buildSheet(r.doc)
  expect(r.warnings).toEqual([]); expect(r.doc.board).toBe(2); expect(r.doc.material).toBe('Greyboard'); expect(r.doc.marks.length).toBe(1)
  expect(planOf(r.doc, sheet).joints.map(j => j.sign * j.angle)).toEqual([45, -90])
  expect(sheet.faces[sheet.parts[0].base].area).toBeCloseTo(1600, 0)
})

test('reads a CMYK file saved by Illustrator', async () => {
  const r = interpret(await read(new Uint8Array(readFileSync('tests/fixtures/illustrator-cmyk.pdf')))), sheet = buildSheet(r.doc)
  expect(r.doc.board).toBe(1.2); expect(r.styles.some(s => s.unsure)).toBe(false); expect(sheet.loose).toEqual([])
  expect(planOf(r.doc, sheet).joints.map(j => `${j.sign * j.angle}#${j.step}`).sort()).toEqual(['-90#1', '60#2', '90#1', '90#1'])
})

test.each(readdirSync('examples').filter(f => f.endsWith('.pdf')))('example %s folds cleanly', async f => {
  const s = summary(interpret(await read(new Uint8Array(readFileSync(`examples/${f}`)))).doc)
  expect([s.clashes, s.hits]).toEqual([0, 0]); expect(s.faces).toBeGreaterThan(4)
})

test('line style rules', () => {
  expect(classify('#231f20', [], 'Layer 1').role).toBe('cut')
  expect(classify('#2e3192', [3, 1.5], '').role).toBe('valley')
  expect(classify('#ed1c24', [4, 1, 1, 1], '')).toEqual({ role: 'mountain', unsure: false })
  expect(classify('#ff0000', [], '').unsure).toBe(true)
  expect(classify('#ff00ff', [], 'CutContour').role).toBe('cut')
  expect(classify('#ff00ff', [], '')).toEqual({ role: 'ignore', unsure: true })
})

test('SVG path data', async () => {
  const { parsePath } = await import('../src/core/svg-path')
  expect(parsePath('M1 2h3v4H1z')).toEqual([[[1, 2], [4, 2]], [[4, 2], [4, 6]], [[4, 6], [1, 6]], [[1, 6], [1, 2]]])
  expect(parsePath('m1,1 2,0-1-1').map(p => p[1])).toEqual([[3, 1], [2, 0]])
  const quarter = parsePath('M0 0a5 5 0 015 5')
  expect(quarter.length).toBe(1)
  expect(quarter[0][1][0]).toBeCloseTo(2.761, 2); expect(quarter[0][3]).toEqual([5, 5])
  expect(parsePath('M0 0A5 5 0 1 1 5 5').length).toBe(3)
})

test('any name can be saved', async () => {
  const doc = TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), at = doc.marks[0].at
  for (const [name, back] of [['上盖', '__'], ['Víko č', 'Víko _'], ['Bob’s “lid” – €5', 'Bob’s “lid” – €5'], ['Lid ✓', 'Lid _']]) {
    const d = { ...doc, material: name, marks: [...doc.marks, { id: newId(), type: 'name' as const, at: [at[0], at[1] + 20] as Pt, text: name }] }
    const r = interpret(await read(await writePdf(d, name))); expect(r.doc.marks.find(m => m.type === 'name')?.text).toBe(back); expect(unprintable(d)).toEqual(name === back ? [] : [name])
  }
})

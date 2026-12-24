import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { PDFDocument, PDFName, PDFNumber, PDFOperator, PDFString, cmyk, degrees, lineTo, moveTo, rgb, StandardFonts, stroke } from 'pdf-lib'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { expect, test } from 'vitest'
import { plate, shape } from '../src/core/extras'
import { inspect, plan as planOf } from '../src/core/fold'
import { classify, interpret } from '../src/core/interpret'
import { addMaterial } from '../src/core/materials'
import { readPdf } from '../src/core/pdf-read'
import { unprintable, writePdf } from '../src/core/pdf-write'
import { buildSheet } from '../src/core/sheet'
import { PAPER, tile } from '../src/core/tiles'
import { relink } from '../src/core/carry'
import { TEMPLATES, templateLabel, type Spec } from '../src/core/templates'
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
  const doc = TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), at = doc.marks[0].at; doc.marks = doc.marks.filter(m => m.type !== 'name')
  for (const [name, back] of [['上盖', '__'], ['Víko č', 'Víko _'], ['Bob’s “lid” – €5', 'Bob’s “lid” – €5'], ['Lid ✓', 'Lid _']]) {
    const d = { ...doc, material: name, marks: [...doc.marks, { id: newId(), type: 'name' as const, at: [at[0], at[1] + 20] as Pt, text: name }] }
    const r = interpret(await read(await writePdf(d, name))); expect(r.doc.marks.find(m => m.type === 'name')?.text).toBe(back); expect(unprintable(d)).toEqual(name === back ? [] : [name])
  }
})

test('labels close to each other stay apart', async () => {
  for (const len of [4, 6, 10]) for (const more of [{ angle: 120, step: 2 }, { angle: 45, step: 1, method: 'halfcut' as const }]) {
    const doc: Doc = { ...TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), marks: [], segs: [...plate('cut', [50, len], 100, 2 * len), { id: newId(), kind: 'valley', p: [60, 0], q: [60, len], ...more }, { id: newId(), kind: 'valley', p: [60, len], q: [60, 2 * len], ...more }] }
    expect(interpret(await read(await writePdf(doc, 'x'))).doc.segs.filter(s => s.kind === 'valley').map(({ angle, step, method }) => ({ angle, step, ...(method && { method }) }))).toEqual([more, more])
  }
  const doc = TEMPLATES[5].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }); doc.marks = [...doc.marks.filter(m => m.type !== 'name'), { id: newId(), type: 'name', at: [...doc.marks.find(m => m.type === 'base')!.at], text: 'Top' }]
  const back = interpret(await read(await writePdf(doc, 'x'))).doc.marks; expect(back.filter(m => m.type === 'base').length).toBe(1); expect(back.find(m => m.type === 'name')?.text).toBe('Top')
})

test('hidden layers are skipped, text included, and a turned page is read as shown', async () => {
  const pdf = await PDFDocument.create(), p = pdf.addPage([300, 200]), f = await pdf.embedFont(StandardFonts.Helvetica), layer = (name: string) => pdf.context.register(pdf.context.obj({ Type: 'OCG', Name: PDFString.of(name) })), [on, off] = [layer('On'), layer('Off')]
  pdf.catalog.set(PDFName.of('OCProperties'), pdf.context.obj({ OCGs: [on, off], D: { OFF: [off], Order: [on, off] } }))
  p.node.setFontDictionary(PDFName.of('F0'), f.ref); p.node.Resources()!.set(PDFName.of('Properties'), pdf.context.obj({ A: on, B: off }))
  const say = (l: string, s: string, y: number) => p.pushOperators(PDFOperator.of('BDC' as never, [PDFName.of('OC'), PDFName.of(l)]), ...[moveTo(10, y), lineTo(90, y), stroke()], PDFOperator.of('BT' as never), PDFOperator.of('Tf' as never, [PDFName.of('F0'), PDFNumber.of(8)]), PDFOperator.of('Td' as never, [PDFNumber.of(10), PDFNumber.of(y)]), PDFOperator.of('Tj' as never, [PDFString.of(s)]), PDFOperator.of('ET' as never), PDFOperator.of('EMC' as never))
  say('A', 'BOARD 2 mm', 50); say('B', 'BOARD 3 mm', 80)
  const raw = await read(await pdf.save()); expect(raw.texts.map(t => t.text)).toEqual(['BOARD 2 mm']); expect(raw.strokes.length).toBe(1)
  const x = (r: typeof raw) => Math.round((Math.min(...r.strokes[0].pieces[0].map(q => q[0])) * 72) / 25.4); expect(x(raw)).toBe(10)
  p.setRotation(degrees(180)); const turned = await read(await pdf.save()); expect(x(turned)).toBe(210); expect(turned.texts[0].at[0]).toBeCloseTo((300 * 25.4) / 72 - raw.texts[0].at[0])
})

test('material names may hold a size or a side', async () => {
  const doc = { ...TEMPLATES[5].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), material: 'Inside liner' }, at = doc.marks.find(m => m.type === 'base')!.at
  addMaterial({ name: 'Greyboard 1.5 mm', t: 1.8, color: '#a9a9a4', density: 630, use: 'board' })
  doc.segs.push(...plate('add', at, 40, 20)); doc.marks.push({ id: newId(), type: 'add', at: [at[0], at[1] + 5], material: 'Greyboard 1.5 mm', side: 'outside' })
  const back = interpret(await read(await writePdf(doc, 'x'))).doc; expect(back.material).toBe('Inside liner'); expect(back.marks.find(m => m.type === 'add')).toMatchObject({ material: 'Greyboard 1.5 mm', t: 1.8, side: 'outside' })
})

test('labels near the edge of the sheet, or of their piece, come back whole', async () => {
  const spec = { block: [100, 80, 30] as [number, number, number], board: 1.5, clearance: 1, insert: 0 }, tape = (doc: Doc, at: Pt, turned = false) => { const r = shape(doc, buildSheet(doc), { id: 'dstape', w: 60, h: 8, turned, side: 'outside' }, at); return { ...doc, segs: [...doc.segs, ...r.segs], marks: [...doc.marks, ...r.marks] } }
  const tell = (d: Doc) => { const s = buildSheet(d), l = planOf(d, s).layers; return [l.stray, l.patches.map(p => [p.material.name, p.t, p.side]), s.faces.map(f => f.name).filter(Boolean).sort()] }, get = (id: string) => TEMPLATES.find(t => t.id === id)!.make(spec)
  const lid = get('mailer'); lid.marks.push({ id: newId(), type: 'name', at: [54.8, -16], text: 'Lid' })
  for (const d of [tape(get('tray'), [-15.9, 43.3]), tape(get('tray'), [119.4, 43.3]), tape(get('tray'), [-15.9, 43.3], true), tape(get('tray'), [50, 100]), tape(lid, [65.4, -19.2])]) expect(tell(interpret(await read(await writePdf(d, 'x'))).doc)).toEqual(tell(d))
})

test('short pieces of a fold keep their labels', async () => {
  for (const [n, len] of [[2, 2], [2, 3.5], [3, 3], [3, 5]]) for (const more of [{ angle: 45 }, { step: 2 }, { angle: 120, step: 12 }]) {
    const doc: Doc = { ...TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), marks: [], segs: [...plate('cut', [50, (n * len) / 2], 100, n * len), ...Array.from({ length: n }, (_, i) => ({ id: newId(), kind: 'valley' as const, p: [60, i * len] as Pt, q: [60, (i + 1) * len] as Pt, ...more }))] }
    expect([n, len, interpret(await read(await writePdf(doc, 'x'))).doc.segs.filter(s => s.kind === 'valley').map(({ angle, step }) => ({ ...(angle && { angle }), ...(step && { step }) }))]).toEqual([n, len, Array(n).fill(more)])
  }
})

test('spaced-out labels from other programs are read whole', async () => {
  const pdf = await PDFDocument.create(), p = pdf.addPage([400, 200]), font = await pdf.embedFont(StandardFonts.Helvetica), say = ['BASE   @0,0,3', 'BOARD 1.5 mm   E-flute', 'ADD 1 mm   Felt   INSIDE']; say.forEach((t, i) => p.drawText(t, { x: 20, y: 40 + i * 40, size: 8, font }))
  expect((await read(await pdf.save())).texts.map(t => t.text)).toEqual(say.map(t => t.replace(/ +/g, ' ')))
})

test('a label that steps off a short fold is not taken by the fold beside it', async () => {
  const doc: Doc = { ...TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }), marks: [], segs: [...plate('cut', [50, 3], 100, 6), ...[60, 64].flatMap(x => [0, 3].map(y => ({ id: newId(), kind: 'valley' as const, p: [x, y] as Pt, q: [x, y + 3] as Pt, step: x === 60 ? 1 : 2 })))] }
  expect(interpret(await read(await writePdf(doc, 'x'))).doc.segs.filter(s => s.kind === 'valley').sort((a, b) => a.p[0] - b.p[0]).map(s => s.step)).toEqual([1, 1, 2, 2])
})

test.each(TEMPLATES)('$name is tied to its numbers again after reopening', async ({ id, make }) => {
  for (const spec of [{ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0, material: 'E-flute' }, { block: [151.3, 95.7, 42], board: 1.7, clearance: 1.25, insert: 12, pad: 5, material: 'E-flute' }, { block: [60, 40, 12], board: 0.4, clearance: 0.5, insert: 0, material: 'Folding carton' }] as Spec[]) {
    const doc = make(spec), at = doc.segs.findIndex(s => s.kind === 'valley'); doc.segs[at] = { ...doc.segs[at], angle: 80 }
    const back = interpret(await read(await writePdf(doc, id, [], true, { template: templateLabel(id, spec) })))
    expect(back.template).toMatchObject({ clearance: spec.clearance, insert: spec.insert, pad: spec.pad ?? 0 })
    const tied = relink(back.doc, make(spec)); expect(tied).not.toBeNull(); expect(tied!.segs[at].angle).toBe(80); expect(tied!.marks.length).toBe(doc.marks.length)
    back.doc.segs.find(s => s.kind === 'cut')!.q[0] += 1; expect(relink(back.doc, make(spec))).toBeNull()
  }
})

test('the board a box was drawn for, and its load, are written where people can read them', async () => {
  const doc = { ...TEMPLATES[0].make({ block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0, material: 'E-flute' }), board: 3, material: 'B-flute', load: { g: 600, stack: 10 } }
  const back = interpret(await read(await writePdf(doc, 'x'))); expect(back.doc).toMatchObject({ board: 3, material: 'B-flute', drawn: 1.5, load: { g: 600, stack: 10 } }); expect(back.warnings).toEqual([])
})

test.each(['a4', 'letter'] as const)('a paper template on %s keeps full size and loses nothing', async paper => {
  const doc = TEMPLATES[0].make({ block: [150, 95, 42], board: 1.5, clearance: 1, insert: 0 }), page1 = await writePdf(doc, 'x', [], false), one = (await PDFDocument.load(page1)).getPage(0).getSize(), pdf = await PDFDocument.load(await tile(page1, paper)), n = pdf.getPageCount(), { width, height } = pdf.getPage(0).getSize(), k = 72 / 25.4
  const long = Math.max(PAPER[paper].w, PAPER[paper].h), short = Math.min(PAPER[paper].w, PAPER[paper].h); expect(Math.max(width, height) / k).toBeCloseTo(long, 3); expect(Math.min(width, height) / k).toBeCloseTo(short, 3)
  expect(n * (width / k - 24) * (height / k - 24)).toBeGreaterThan((one.width * one.height) / k / k); expect(n).toBeLessThan(10)
  // Read back, a line inside one page is as long as it was drawn
  const raw = await read(await pdf.save()), slot = raw.strokes.flatMap(s => s.pieces).map(q => Math.hypot(q[0][0] - q.at(-1)![0], q[0][1] - q.at(-1)![1])), real = doc.segs.map(s => Math.hypot(s.p[0] - s.q[0], s.p[1] - s.q[1])); expect(slot.length).toBeGreaterThan(20); expect(slot.every(v => real.some(r => Math.abs(r - v) < 0.02))).toBe(true)
})

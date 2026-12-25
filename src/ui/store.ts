import { useSyncExternalStore } from 'react'
import { carry, follows, relink } from '../core/carry'
import { ITEMS, clearOfHoles, coverPanel, punch, shape, type Placing } from '../core/extras'
import { inspect, plan as planOf, type Plan, type Report } from '../core/fold'
import { outlines, type Patch } from '../core/layers'
import { MATERIALS, addMaterial, type Material } from '../core/materials'
import { addPanels, basePanel, type Flap } from '../core/grow'
import { flip } from '../core/mirror'
import { production } from '../core/production'
import type { Raw, Role, StyleRow } from '../core/interpret'
import { buildSheet, closeGaps, faceAt, inLoop, splitAtCrossings, wholeFolds, type Sheet } from '../core/sheet'
import { TEMPLATES, type Spec } from '../core/templates'
import { bounds, dist, emptyDoc, isBoard, isFold, mapSeg, newId, segPoints, type Doc, type Kind, type Mark, type Pt, type Seg, type V3 } from '../core/types'

export type Tool = 'select' | 'stretch' | 'line' | 'rect' | 'circle' | 'base' | 'glue' | 'measure' | 'place'
export type Board = 'own' | 'kraft' | 'white' | 'grey' | 'black'
export const isMac = typeof window !== 'undefined' && window.desk ? window.desk.platform === 'darwin' : typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform)
/** A drawing in the undo history, with the template it was following */
interface Step { doc: Doc; origin: State['origin'] }
export interface State {
  doc: Doc; sheet: Sheet; plan: Plan; report: Report
  past: Step[]; future: Step[]
  /** Selected line and mark ids */
  sel: Set<number>
  /** Points picked with the stretch tool */
  nodes: Pt[]
  face: number; hover: number
  tool: Tool; kind: Kind
  /** Position on the timeline in stages: 0 = flat, plan.packed = closed */
  t: number; playing: boolean
  /** What the palette will put down next */
  placing: Placing
  file: string | null; name: string; dirty: boolean
  /** True while the drawing on disk holds things this app would drop when saving */
  foreign: boolean
  raw: Raw | null; roles: Record<string, Role>; styles: StyleRow[]; notes: string[]
  /** Set while the board is what a template produced; `made` is its untouched result */
  origin: { id: string; spec: Spec; made: Doc } | null
  /** The product size is known, so the fit can be checked */
  sized: boolean
  dialog: 'new' | 'help' | 'keys' | 'guide' | null
  /** Set while a new material is being described; called with its name */
  onMaterial: ((name: string) => void) | null
  /** The file changed on disk while there were unsaved edits here */
  stale: boolean
  toast: { text: string; bad?: boolean; undo?: boolean } | null
  /** Problem panels are tinted in 3D */
  flagged: boolean
  colour: Board; xray: boolean; showBlock: boolean
  /** Another version shown faintly underneath */
  ghost: { name: string; segs: Seg[]; base: Pt; size: V3; weight: number } | null
  fit: number
  /** Last zoom step asked for from the menu; `n` tells two apart */
  zoom: { n: number; by: number }
  /** Sides the circle tool draws; 0 = round */
  sides: number
  /** Goes up whenever a different drawing is loaded, so slow file work can tell it is out of date */
  session: number
}

const derive = (doc: Doc) => { const sheet = buildSheet(doc), plan = planOf(doc, sheet); return { doc, sheet, plan, report: inspect(doc, sheet, plan) } }
/** A closed pack stays closed when an edit changes the number of stages. */
const redraw = (doc: Doc) => { const d = derive(doc); return { ...d, t: state.t === state.plan.packed ? d.plan.packed : Math.min(state.t, d.plan.stages.length) } }
let state: State = {
  ...derive(emptyDoc()), past: [], future: [], sel: new Set(), nodes: [], face: -1, hover: -1, tool: 'select', kind: 'cut', t: 0, placing: { id: 'strip', w: 60, h: 12, turned: false, side: 'inside' }, playing: false,
  file: null, name: 'Untitled box', dirty: false, foreign: false, raw: null, roles: {}, styles: [], notes: [], origin: null, sized: true, dialog: null, onMaterial: null, stale: false, toast: null, flagged: true, colour: 'own', xray: false, showBlock: true, ghost: null, fit: 0, session: 0, zoom: { n: 0, by: 1 }, sides: 0,
}
for (const m of (() => { try { return JSON.parse(localStorage.getItem('materials') ?? '[]') as Material[] } catch { return [] } })()) addMaterial(m)
export function saveMaterial(m: Material) { addMaterial({ ...m, own: true }); localStorage.setItem('materials', JSON.stringify(MATERIALS.filter(x => x.own))) }
const listeners = new Set<() => void>()
export const get = () => state
export function set(patch: Partial<State>) {
  const was = state
  state = { ...state, ...patch }
  if (was.dirty !== state.dirty) window.desk?.dirty(state.dirty)
  if (was.name !== state.name || was.file !== state.file) window.desk?.title(state.name, state.file)
  listeners.forEach(f => f())
}
export const subscribe = (f: () => void) => { listeners.add(f); return () => void listeners.delete(f) }
export const use = <T,>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state))

let toastTimer = 0
export function toast(text: string, bad = false, undo = false) { set({ toast: { text, bad, undo } }); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => set({ toast: null }), undo ? 12000 : bad ? 7000 : 3500) }

// ---- Changing the drawing ----

const DRAFT = 'draft'
let draftTimer = 0
function keepDraft() {
  if (!state.dirty) return dropDraft()
  clearTimeout(draftTimer)
  draftTimer = window.setTimeout(() => { const { doc, name, file, foreign, origin, sized } = state; localStorage.setItem(DRAFT, JSON.stringify({ doc, name, file, foreign, sized, from: origin && { id: origin.id, spec: origin.spec } })) }, 400)
}
/** Unsaved work from a session that ended without closing properly. */
export const lostDraft = (): { doc: Doc; name: string; foreign: boolean; sized?: boolean; from?: { id: string; spec: Spec } | null } | null => { try { return JSON.parse(localStorage.getItem(DRAFT) ?? 'null') } catch { return null } }
export const dropDraft = () => { clearTimeout(draftTimer); localStorage.removeItem(DRAFT) }

/** Show a change without recording it; used while dragging. */
export const preview = (doc: Doc) => set(redraw(doc))
/** Apply a change as one undo step. `before` is the drawing at the start of a drag. */
export function commit(doc: Doc, patch: Partial<State> = {}, before = state.doc) {
  if (doc.segs.length && !before.segs.length && doc.drawn === undefined) doc = { ...doc, drawn: doc.board, drawnIn: doc.material }
  const next = redraw(doc), was = state.origin
  set({ ...next, past: [...state.past.slice(-199), { doc: before, origin: state.origin }], future: [], dirty: true, origin: state.origin && follows(doc, state.origin.made, next.plan.layers) ? state.origin : null, ...(doc.block !== before.block && !state.sized && { sized: true, showBlock: true }), ...(doc.segs === before.segs && doc.marks === before.marks ? {} : { raw: null, styles: [] }), ...patch })
  keepDraft()
  if (was && !state.origin) toast('This box no longer resizes with its numbers, because its board was changed by hand.', false, true)
}
function travel(from: 'past' | 'future', to: 'past' | 'future') {
  const step = state[from].at(-1)
  if (!step) return
  set({ ...redraw(step.doc), [from]: state[from].slice(0, -1), [to]: [...state[to], { doc: state.doc, origin: state.origin }], sel: new Set(), nodes: [], face: -1, dirty: true, origin: step.origin, ...(step.doc.segs === state.doc.segs && step.doc.marks === state.doc.marks ? {} : { raw: null, styles: [] }), toast: null, ...(!state.file && step.origin && step.origin.id !== state.origin?.id && TEMPLATES.some(t => t.name === state.name) && { name: TEMPLATES.find(t => t.id === step.origin!.id)!.name }) })
  keepDraft()
}
export const undo = () => travel('past', 'future')
export const redo = () => travel('future', 'past')

/** Bring a lost draft back. Its ids are from an earlier session and may be in use by now, so everything gets a new one. */
export function recover() {
  const d = lostDraft(), fresh = <T extends { id: number }>(x: T): T => ({ ...x, id: newId() })
  if (!d) return
  const doc = { ...d.doc, segs: d.doc.segs.map(fresh), marks: d.doc.marks.map(fresh) }, back = d.from && link(doc, d.from.id, d.from.spec)
  load(back ? back.doc : doc, { name: d.name, foreign: d.foreign, dirty: true, sized: d.sized ?? true, ...(back && { origin: back.origin }) })
}
/** Tie a drawing to the template it came from, if its board still matches. */
export function link(doc: Doc, id: string, spec: Spec): { doc: Doc; origin: NonNullable<State['origin']> } | null {
  const made = TEMPLATES.find(t => t.id === id)?.make(spec), back = made && relink(doc, made)
  return back ? { doc: { ...back, block: made.block, blockPos: made.blockPos }, origin: { id, spec, made } } : null
}

/** Start from a different drawing altogether. */
export function load(doc: Doc, patch: Partial<State> = {}) {
  const d = derive(doc)
  set({ ...d, past: [], future: [], sel: new Set(), nodes: [], face: -1, hover: -1, dirty: false, foreign: false, file: null, raw: null, roles: {}, styles: [], notes: [], origin: null, sized: true, ghost: null, stale: false, dialog: null, tool: 'select', playing: false, fit: state.fit + 1, session: state.session + 1, ...patch, t: Math.min(patch.t ?? d.plan.packed, d.plan.stages.length) })
  keepDraft()
}

export const DEFAULT_SPEC: Spec = { block: [100, 80, 30], board: 1.5, clearance: 1, insert: 0 }
export function fromTemplate(id: string, spec: Spec, keep = false) {
  const tpl = TEMPLATES.find(t => t.id === id)!, made = tpl.make(spec), origin = { id, spec, made }
  localStorage.setItem('spec', JSON.stringify({ id, spec }))
  if (!keep) { load(made, { name: tpl.name, origin, dirty: true, showBlock: true }); return keepDraft() }
  const kept = state.origin?.id === id && carry(state.doc, state.origin.made, made)
  if (state.origin && !kept && state.doc.segs.length + state.doc.marks.length > state.origin.made.segs.length + state.origin.made.marks.length) toast('The new version has different panels, so the pieces you added were left out. Undo brings them back.', true)
  const other = state.origin && state.origin.id !== id // another type of box: never saved over the file of the first
  if (other) void window.desk?.watch(null)
  commit(kept || { ...made, grain: state.doc.grain, load: state.doc.load }, { origin, sel: new Set(), face: -1, fit: state.fit + 1, ...(other && { file: null, foreign: false, stale: false, name: tpl.name }) })
}

const patchSegs = (ids: Set<number>, f: (s: Seg) => Seg) => commit({ ...state.doc, segs: state.doc.segs.map(s => (ids.has(s.id) ? f(s) : s)) })
/** Change the selected folds, all pieces of each. */
export const patchFolds = (f: (s: Seg) => Seg, show: (doc: Doc) => void = commit) => { const ids = wholeFolds(state.sheet, state.sel); show({ ...state.doc, segs: state.doc.segs.map(s => (ids.has(s.id) && isFold(s.kind) ? f(s) : s)) }) }
export function setKind(kind: Kind) {
  set({ kind })
  if (state.doc.segs.some(s => state.sel.has(s.id))) patchSegs(isFold(kind) ? wholeFolds(state.sheet, state.sel) : state.sel, s => { const { angle, step, method, ...rest } = s; return isFold(kind) ? { ...s, kind } : { ...rest, kind } })
}
export function remove() {
  if (!state.sel.size) return
  commit({ ...state.doc, segs: state.doc.segs.filter(s => !state.sel.has(s.id)), marks: state.doc.marks.filter(m => !state.sel.has(m.id)) }, { sel: new Set() })
}
const mapSelected = (doc: Doc, sel: Set<number>, f: (p: Pt) => Pt): Doc => ({ ...doc, segs: doc.segs.map(s => (sel.has(s.id) ? mapSeg(s, f) : s)), marks: doc.marks.map(m => (sel.has(m.id) ? { ...m, at: f(m.at) } : m)) })
/** Move the picked points; lines that own only one of them stretch. */
export function stretched(doc: Doc, nodes: Pt[], dx: number, dy: number): Doc {
  const hit = (p: Pt) => nodes.some(n => dist(n, p) < 0.01), f = (p: Pt): Pt => (hit(p) ? [p[0] + dx, p[1] + dy] : p)
  return { ...doc, segs: doc.segs.map(s => { const m = mapSeg(s, f); return s.c ? { ...m, c: [hit(s.p) ? [s.c[0][0] + dx, s.c[0][1] + dy] : s.c[0], hit(s.q) ? [s.c[1][0] + dx, s.c[1][1] + dy] : s.c[1]] as [Pt, Pt] } : m }), marks: doc.marks.map(m => ({ ...m, at: f(m.at) })) }
}
/** Move the selection. One board line takes the lines joined to it along, so its panels stay whole; `loose` leaves them behind. */
export function moved(doc: Doc, sel: Set<number>, dx: number, dy: number, loose = false): Doc {
  const one = sel.size === 1 && !loose ? doc.segs.find(s => sel.has(s.id) && isBoard(s.kind) && !s.c) : undefined
  return one ? stretched(doc, [one.p, one.q], dx, dy) : mapSelected(doc, sel, p => [p[0] + dx, p[1] + dy])
}
/** Scale the selection about its centre to a new width and height. */
export function resizeSelected(w: number, h: number) {
  const b = bounds(picked().segs.flatMap(segPoints))
  commit(mapSelected(state.doc, state.sel, q => [b.cx + ((q[0] - b.cx) * w) / (b.w || 1), b.cy + ((q[1] - b.cy) * h) / (b.h || 1)]))
}
export function moveBy(dx: number, dy: number) {
  if (!dx && !dy) return
  if (state.nodes.length) commit(stretched(state.doc, state.nodes, dx, dy), { nodes: state.nodes.map(n => [n[0] + dx, n[1] + dy]) })
  else if (state.sel.size) commit(moved(state.doc, state.sel, dx, dy))
}

let clip: { segs: Seg[]; marks: Mark[] } = { segs: [], marks: [] }
const picked = () => ({ segs: state.doc.segs.filter(s => state.sel.has(s.id)), marks: state.doc.marks.filter(m => state.sel.has(m.id)) })
function paste(from: typeof clip) {
  if (!from.segs.length && !from.marks.length) return
  const off = (p: Pt): Pt => [p[0] + 5, p[1] - 5], segs = from.segs.map(s => ({ ...mapSeg(s, off), id: newId() })), marks = from.marks.map(m => ({ ...m, at: off(m.at), id: newId() }))
  commit({ ...state.doc, segs: [...state.doc.segs, ...segs], marks: [...state.doc.marks, ...marks] }, { sel: new Set([...segs, ...marks].map(x => x.id)), nodes: [], tool: 'select' })
  return { segs, marks }
}

/** Selection, or the whole drawing when nothing is selected. */
const target = () => (state.sel.size ? state.sel : new Set([...state.doc.segs, ...state.doc.marks].map(x => x.id)))
export function scaleAll(k: number) { if (k > 0 && isFinite(k)) commit({ ...state.doc, segs: state.doc.segs.map(s => mapSeg(s, p => [p[0] * k, p[1] * k])), marks: state.doc.marks.map(m => ({ ...m, at: [m.at[0] * k, m.at[1] * k] })) }, { fit: state.fit + 1 }) }

/** The corner shared by two selected straight lines, if there is one. */
export function corner(): { a: Seg; b: Seg; at: Pt } | null {
  const s = picked().segs
  if (s.length !== 2 || s.some(x => x.c)) return null
  for (const p of [s[0].p, s[0].q]) for (const q of [s[1].p, s[1].q]) if (dist(p, q) < 0.1) return { a: s[0], b: s[1], at: p }
  return null
}
/** Every corner where two selected straight lines meet. */
export function corners(): { a: Seg; b: Seg; at: Pt }[] {
  const s = picked().segs.filter(x => !x.c), out: { a: Seg; b: Seg; at: Pt }[] = []
  s.forEach((a, i) => s.slice(i + 1).forEach(b => { for (const p of [a.p, a.q]) for (const q of [b.p, b.q]) if (dist(p, q) < 0.1 && Math.abs((a.q[0] - a.p[0]) * (b.q[1] - b.p[1]) - (a.q[1] - a.p[1]) * (b.q[0] - b.p[0])) > 1e-6) out.push({ a, b, at: p }) }))
  return out
}
/** Round every selected corner, as one undo step. */
export function round(r: number) {
  const n = corners().length, before = state
  if (n < 2) return fillet(r)
  const ids = new Set(picked().segs.map(s => s.id)), added: number[] = []
  for (let i = 0; i < n; i++) {
    set({ sel: ids })
    const c = corners()[0]; if (!c) break
    set({ sel: new Set([c.a.id, c.b.id]) }); const was = state.doc; fillet(r)
    if (state.doc === was) { const told = state.toast; set({ ...before, toast: told }); return } // one that does not fit leaves them all alone
    added.push(...state.sel)
  }
  set({ past: [...before.past.slice(-199), { doc: before.doc, origin: before.origin }], sel: new Set([...ids, ...added]) }); keepDraft()
}
function fillet(r: number) {
  const c = corner()
  if (!c || !(r > 0)) return toast('Select two lines that share a corner first.', true)
  const far = (s: Seg) => (dist(s.p, c.at) < 0.1 ? s.q : s.p), dir = (s: Seg): Pt => { const f = far(s), l = dist(f, c.at); return [(f[0] - c.at[0]) / l, (f[1] - c.at[1]) / l] }
  const u = dir(c.a), v = dir(c.b), angle = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))), cut = r / Math.tan(angle / 2)
  if (!isFinite(cut) || angle > Math.PI - 0.01 || cut > dist(far(c.a), c.at) - 0.01 || cut > dist(far(c.b), c.at) - 0.01) return toast(`A ${r} mm radius does not fit on this corner.`, true)
  const p: Pt = [c.at[0] + u[0] * cut, c.at[1] + u[1] * cut], q: Pt = [c.at[0] + v[0] * cut, c.at[1] + v[1] * cut], h = (4 / 3) * Math.tan((Math.PI - angle) / 4) * r
  const trim = (s: Seg, to: Pt): Seg => (dist(s.p, c.at) < 0.1 ? { ...s, p: to } : { ...s, q: to })
  const curve: Seg = { id: newId(), kind: c.a.kind, p, q, c: [[p[0] - u[0] * h, p[1] - u[1] * h], [q[0] - v[0] * h, q[1] - v[1] * h]] }
  commit({ ...state.doc, segs: [...state.doc.segs.map(s => (s.id === c.a.id ? trim(s, p) : s.id === c.b.id ? trim(s, q) : s)), curve] }, { sel: new Set([curve.id]) })
}

/** Set, change or clear (null) the mark of a type on a panel. */
export function panelMark(type: Mark['type'], face: number, patch: Partial<Mark> | null, at?: Pt) {
  const { sheet, doc } = state, old = doc.marks.find(m => m.type === type && faceAt(sheet, m.at)?.id === face)
  if (!patch) return old && commit({ ...doc, marks: doc.marks.filter(m => m !== old) })
  commit({ ...doc, marks: old ? doc.marks.map(m => (m === old ? { ...m, ...patch } : m)) : [...doc.marks, { id: newId(), type, at: at ?? insideOf(face), ...patch }] })
}
/** A spot on a panel, clear of its other marks where possible. */
function insideOf(face: number): Pt {
  const { sheet, plan, doc } = state, b = bounds(sheet.faces[face].loop.map(i => sheet.pts[i])), piece = plan.layers.pieces.find(p => p.kind === 'board' && p.face === face)!
  const spots: Pt[] = [0.5, 0.35, 0.65, 0.2, 0.8].flatMap(v => [0.5, 0.3, 0.7].map((u): Pt => [b.x0 + b.w * u, b.y0 + b.h * v])), [i, j, k] = piece.tris.map(n => piece.pts[n])
  return spots.find(p => faceAt(sheet, p)?.id === face && doc.marks.every(m => dist(m.at, p) > 6)) ?? spots.find(p => faceAt(sheet, p)?.id === face) ?? [(i[0] + j[0] + k[0]) / 3, (i[1] + j[1] + k[1]) / 3]
}
export function toggleMark(type: 'base' | 'glue', face: number, at: Pt) {
  const { sheet, doc } = state, part = sheet.parts[sheet.faces[face].part]
  if (type === 'glue') return panelMark('glue', face, sheet.faces[face].glue ? null : {}, at)
  if (part.mark && faceAt(sheet, part.mark.at)?.id === face) return
  const old = part.mark // one base per part; its placement carries over
  commit({ ...doc, marks: [...doc.marks.filter(m => m !== old), { id: newId(), ...old, type: 'base', at }] })
}

export const baseCentre = (s: Sheet): Pt => { const p = s.parts[0], b = bounds(p ? s.faces[p.base].loop.map(i => s.pts[i]) : s.pts.length ? s.pts : [[0, 0]]); return [b.cx, b.cy] }
/** Lay another version under this one, lined up on the base panel. */
export function compare(doc: Doc, name: string) {
  const d = derive(doc)
  set({ ghost: { name, segs: doc.segs, base: baseCentre(d.sheet), size: d.report.size, weight: production(doc, d.sheet, d.plan.layers).weight } })
}

// ---- Added and removed areas ----

/** Keep a new label clear of the ones already there, without leaving its outline. */
function clearLabel(marks: Mark[], segs: Seg[]): Mark[] {
  const loop = outlines(segs.filter(s => !isBoard(s.kind)))[0]?.loop
  if (!loop) return marks
  const b = bounds(loop), free = (p: Pt) => state.doc.marks.every(m => Math.abs(m.at[1] - p[1]) > 5 || Math.abs(m.at[0] - p[0]) > 18)
  return marks.map(m => { const spots = [0.5, 0.25, 0.75, 0.15, 0.85].flatMap(v => [0.5, 0.25, 0.75].map((u): Pt => [b.x0 + b.w * u, b.y0 + b.h * v])); return free(m.at) ? m : { ...m, at: spots.find(p => inLoop(p, loop) && free(p)) ?? m.at } })
}
export function place(at: Pt, more = false) {
  const { doc, sheet, placing, plan } = state, item = ITEMS.find(i => i.id === placing.id)!, r = shape(doc, sheet, placing, at)
  if (!r.segs.length && !r.cut.length) return toast(item.edge ? 'Click close to a cut edge.' : 'Click on a panel.', true)
  let segs = doc.segs
  for (const c of r.cut) segs = punch(segs, buildSheet({ ...doc, segs }), c)
  // A seal goes on once the box is closed, then folds over the edge
  const last = plan.stages[plan.packed - 1]?.at ?? 0
  const marks = item.id === 'seal' ? r.marks.map(m => ({ ...m, step: Math.floor(last) + 1 })) : r.marks, extra = item.id === 'seal' ? r.segs.map(s => (s.kind === 'valley' ? { ...s, step: Math.floor(last) + 2 } : s)) : r.segs
  // A name that ends up on the strip belongs to the panel around it
  const old = item.id === 'tear' && r.segs[0] ? doc.marks.map(m => {
    const k = placing.turned ? 0 : 1, off = m.at[k] - at[k]
    if (m.type === 'tear' || m.type === 'add' || m.type === 'peel' || Math.abs(off) > placing.h / 2 + 1) return m
    const f = faceAt(sheet, m.at)
    return f && f === faceAt(sheet, at) ? { ...m, at: [placing.h / 2 + 4, -placing.h / 2 - 4].map((d): Pt => (k ? [m.at[0], at[1] + d] : [at[0] + d, m.at[1]])).find(p => faceAt(sheet, p) === f) ?? m.at } : m
  }) : clearOfHoles(doc.marks, sheet, r.cut)
  const opening = item.edge || item.id === 'tear' ? [] : segs.filter(s => !doc.segs.includes(s) && r.cut.flat().some(c => c.id === s.id)) // a window can be moved or resized at once
  commit({ ...doc, segs: [...segs, ...extra], marks: [...old, ...(item.id === 'seal' ? marks : clearLabel(marks, extra))] }, { sel: new Set(marks.some(m => m.type !== 'tear') ? [...extra, ...marks].map(x => x.id) : opening.map(s => s.id)), face: -1, ...(!more && { tool: 'select' }) })
}
export function cover(face: number, kind: 'add' | 'peel', margin: number, mark: Partial<Mark>) {
  const add = (m: number) => coverPanel(state.sheet, face, kind, m, mark), sum = (c: { segs: Seg[]; marks: Mark[] }): Doc => ({ ...state.doc, segs: [...state.doc.segs, ...c.segs], marks: [...state.doc.marks, ...c.marks] })
  let c = add(margin)
  if (c && kind === 'add' && margin > 0) { // small enough to clear the flaps and tabs that end up beside it
    const before = state.report.clashes.length, t = state.sheet.parts[state.sheet.faces[face].part].t, tries = [0, 1, 2, 4, 6, 9, 12, 16].flatMap(k => { const x = add(margin + k * Math.max(1, t)); return x ? [x] : [] }).map(x => ({ x, n: 0 }))
    let best = Infinity
    for (const o of tries) { o.n = derive(sum(o.x)).report.clashes.length - before; if (o.n < best) { best = o.n; c = o.x } if (o.n <= 0) break }
  }
  if (!c) return toast('This panel is too small for that.', true)
  commit({ ...state.doc, segs: [...state.doc.segs, ...c.segs], marks: [...state.doc.marks, ...clearLabel(c.marks, c.segs)] }, { sel: new Set([...c.segs, ...c.marks].map(x => x.id)), face: -1, tool: 'select' })
}
/** The add-on or peeled area whose whole outline is selected. */
export const pickedPatch = (s: State): Patch | undefined => (s.sel.size ? s.plan.layers.patches.find(p => p.segs.every(i => s.sel.has(i)) && [...s.sel].every(i => p.segs.includes(i) || i === p.mark?.id || s.doc.segs.some(g => g.id === i && isFold(g.kind)))) : undefined)
export const selectPatch = (p: Patch) => set({ sel: new Set([...p.segs, ...(p.mark ? [p.mark.id] : [])]), face: -1 })
export function editPatch(p: Patch, change: Partial<Mark>) {
  if (p.mark) return commit({ ...state.doc, marks: state.doc.marks.map(m => (m.id === p.mark!.id ? { ...m, ...change } : m)) })
  const mark: Mark = { id: newId(), type: p.kind, at: p.at, ...change }
  // Labels go in drawing order, like the pieces they describe
  const { patches } = state.plan.layers, next = patches.slice(patches.indexOf(p) + 1).find(q => q.kind === p.kind && q.mark)?.mark, i = next ? state.doc.marks.indexOf(next) : state.doc.marks.length
  commit({ ...state.doc, marks: state.doc.marks.toSpliced(i, 0, mark) }, { sel: new Set([...state.sel, mark.id]) })
}
export function resizePatch(p: Patch, w: number, h: number) {
  const b = bounds(p.outer), f = (q: Pt): Pt => [b.cx + ((q[0] - b.cx) * w) / b.w, b.cy + ((q[1] - b.cy) * h) / b.h]
  commit(mapSelected(state.doc, state.sel, f))
}
/** A parallel copy of the selected straight lines, `d` mm to their left (negative: right). */
export function offsetCopy(d: number) {
  const made = state.doc.segs.filter(s => state.sel.has(s.id) && !s.c).map(s => { const l = dist(s.p, s.q), n: Pt = [(-(s.q[1] - s.p[1]) / l) * d, ((s.q[0] - s.p[0]) / l) * d]; return { ...mapSeg(s, p => [p[0] + n[0], p[1] + n[1]]), id: newId() } })
  if (made.length) commit({ ...state.doc, segs: [...state.doc.segs, ...made] }, { sel: new Set(made.map(s => s.id)) })
}

/** Fold a new panel up from each selected edge. */
export function growPanels(length: number, as: Flap = 'panel') {
  const r = addPanels(state.doc, state.sheet, state.sel, length, as)
  if (!r.ends.length) return toast('There is no room for a panel on this edge.', true)
  commit(r.doc, { sel: new Set(r.ends.length === 1 && as === 'panel' ? r.ends : []), fit: state.fit + 1 }) // a single wall is ready for its lid
  if (r.skipped) toast(`${r.skipped} edge${r.skipped > 1 ? 's' : ''} left as ${r.skipped > 1 ? 'they were' : 'it was'}: too short, or there is board in the way.`)
}
/** A new sheet holding just the panel the block stands on, its edges selected and ready for walls. */
export function startWithBase(spec: Spec) {
  const doc = { ...emptyDoc(), block: spec.block, board: spec.board, material: spec.material ?? 'E-flute', drawn: spec.board, drawnIn: spec.material ?? 'E-flute' }, b = basePanel(doc, spec.clearance)
  load({ ...doc, ...b }, { name: 'Untitled box', dirty: true, showBlock: true, sel: new Set(b.segs.map(s => s.id)) })
}

/** Change where a part sits in the finished pack. */
export function placePart(index: number, patch: Partial<Mark>) {
  const part = state.sheet.parts[index], f = state.sheet.faces[part.base]
  if (part.mark) return commit({ ...state.doc, marks: state.doc.marks.map(m => (m === part.mark ? { ...m, ...patch } : m)) })
  const b = bounds(f.loop.map(i => state.sheet.pts[i]))
  commit({ ...state.doc, marks: [...state.doc.marks, { id: newId(), type: 'base', at: [b.cx, b.cy], ...patch }] })
}

const typing = () => { const e = document.activeElement; return e instanceof HTMLInputElement && e.type !== 'range' && e.type !== 'checkbox' }
export const drawing: Record<string, () => void> = {
  undo, redo, copy: () => { clip = picked() }, cut: () => { clip = picked(); remove() }, paste: () => { clip = paste(clip) ?? clip }, duplicate: () => { paste(picked()) },
  'select-all': () => set({ sel: new Set([...state.doc.segs, ...state.doc.marks].map(x => x.id)), tool: 'select', nodes: [] }),
  split: () => { const n = state.doc.segs.length, ids = target(), segs = splitAtCrossings(state.doc.segs, ids, newId); segs.length > n ? commit({ ...state.doc, segs }, { sel: new Set() }) : toast('Nothing crosses these lines.') },
  fillet: () => round(3),
  ...Object.fromEntries((['mirror-x', 'mirror-y', 'rotate'] as const).map(k => [k, () => { const ids = target(); if (ids.size) commit(flip(state.doc, state.sheet, ids, k)) }])),
  swap: () => patchSegs(target(), s => (isFold(s.kind) ? { ...s, kind: s.kind === 'valley' ? 'mountain' : 'valley' } : s)),
  'close-gaps': () => { const own = state.doc.segs.filter(s => isBoard(s.kind)), closed = closeGaps(own), segs = [...closed, ...state.doc.segs.filter(s => !isBoard(s.kind))], was = state.sheet.loose.length; if (closed.every((g, i) => dist(g.p, own[i].p) < 1e-6 && dist(g.q, own[i].q) < 1e-6)) return toast('No gaps under 1 mm were found.'); commit({ ...state.doc, segs }); const now = state.sheet.loose.length; toast(now < was ? `Closed ${was - now} open end${was - now > 1 ? 's' : ''}.` : 'No gaps under 1 mm were found.') },
  'compare-now': () => { compare(state.doc, `${state.name}, as it was`); toast('Holding this version. Change something and the old outline stays in purple.') }, 'compare-off': () => set({ ghost: null }),
  fit: () => set({ fit: state.fit + 1 }), 'zoom-in': () => set({ zoom: { n: state.zoom.n + 1, by: 1.25 } }), 'zoom-out': () => set({ zoom: { n: state.zoom.n + 1, by: 0.8 } }), help: () => set({ dialog: 'help' }), keys: () => set({ dialog: 'keys' }), play: () => set({ playing: !state.playing }), new: () => set({ dialog: 'new' }),
}
const TEXT = new Set(['undo', 'redo', 'copy', 'cut', 'paste', 'select-all'])
const EDITS = new Set([...TEXT, 'duplicate', 'split', 'fillet', 'mirror-x', 'mirror-y', 'rotate', 'swap', 'close-gaps'])
export function run(id: string) {
  if ((state.dialog || state.onMaterial) && EDITS.has(id)) return // the drawing is behind a window
  if (typing()) { if (TEXT.has(id)) return; (document.activeElement as HTMLElement).blur() } // a number still being typed counts
  drawing[id]?.()
}
export { typing }

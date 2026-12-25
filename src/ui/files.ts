import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { readDxf, writeDxf, writeSvg } from '../core/cutfile'
import { classify, interpret, rescale, type Raw, type Role } from '../core/interpret'
import { readPdf } from '../core/pdf-read'
import { unprintable, writePdf } from '../core/pdf-write'
import { tile } from '../core/tiles'
import { TEMPLATES, templateLabel } from '../core/templates'
import { issues } from './checks'
import { compare, drawing, dropDraft, get, link, load, lostDraft, recover, set, toast } from './store'
import { readSvg } from './svg-read'
import { stage } from './stage'

declare global {
  interface Window {
    desk?: {
      platform: string
      ready(): Promise<string | null>; choose(): Promise<string | null>; chooseSave(name: string, ext: string): Promise<string | null>
      read(file: string): Promise<Uint8Array>; write(file: string, data: Uint8Array): Promise<void>; watch(file: string | null): Promise<void>
      dirty(v: boolean): Promise<void>; title(name: string, file: string | null): Promise<void>; close(): Promise<void>
      ask(message: string, detail: string, buttons: string[]): Promise<number>; illustrator(file: string): Promise<void>; reveal(file: string): Promise<void>
      dropped(file: File): Promise<void>; on(channel: string, fn: (...a: never[]) => void): void
    }
  }
}
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const desk = () => window.desk!
const filename = (f: string) => f.split(/[\\/]/).pop()!
const base = (f: string) => filename(f).replace(/\.(pdf|ai|svg|dxf)$/i, '')
const message = (e: unknown) => (e instanceof Error ? e.message.replace(/^Error invoking remote method '\w+': (Error: )?/, '') : String(e))

/** `ours`: last written by this app. `rules`: drawn by the published rules, which stays true after a round trip through Illustrator. */
async function parse(file: string): Promise<{ raw: Raw; ours: boolean; rules: boolean }> {
  const data = await desk().read(file)
  if (/\.svg$/i.test(file)) return { raw: readSvg(new TextDecoder().decode(data)), ours: false, rules: false }
  if (/\.dxf$/i.test(file)) return { raw: readDxf(new TextDecoder().decode(data)), ours: false, rules: false }
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 })
  try {
    const pdf = await task.promise, info = (await pdf.getMetadata()).info as { Creator?: string }
    const raw = await readPdf(pdf, pdfjs.OPS), ours = info.Creator === 'Packaging Composer'
    return { raw, ours, rules: ours || raw.texts.some(t => /^Scale 1:1\. Drawn from the inside/.test(t.text)) }
  } finally { void task.destroy() }
}

/** Give meaning to a file's lines. Values the file does not state keep what is on screen. */
function understand(raw: Raw, roles: Record<string, Role>, fresh = false) {
  const r = interpret(raw, roles), now = get().doc
  if (!r.hasBoard) Object.assign(r.doc, { board: now.board, material: now.material, grain: now.grain })
  if (!r.hasBlock) { r.doc.block = now.block; r.doc.blockPos = now.blockPos }
  const notes = [...r.warnings], tpl = r.template && TEMPLATES.find(t => t.name === r.template!.name)
  if (!r.hasBoard) notes.push(`This file does not say which board it is for. Using ${now.material}, ${+now.board.toFixed(2)} mm. Change it under Board if that is wrong.`)
  if (!r.hasBlock) notes.push('This file does not say how big the product is. Type its size under Product and the fit is checked.')
  // The template line in the file lets the box follow its numbers again
  const tied = tpl && r.hasBlock && r.hasBoard ? link(r.doc, tpl.id, { block: r.doc.block, board: r.doc.board, material: r.doc.material, clearance: r.template!.clearance, insert: r.template!.insert, ...(r.template!.pad && { pad: r.template!.pad }) }) : null
  if (tpl && !tied) notes.push(`This ${tpl.name.toLowerCase()} was changed by hand, so its size is fixed.`)
  return { doc: tied?.doc ?? r.doc, hasBlock: r.hasBlock, patch: { raw, roles, styles: r.styles.map(s => ({ ...s, again: fresh && s.key in roles && classify(s.color, s.dash, s.layer).unsure })), notes, sized: r.hasBlock, origin: tied?.origin ?? null } }
}
const remembered = (): Record<string, Role> => { try { return JSON.parse(localStorage.getItem('roles') ?? '{}') } catch { return {} } }
/** Answers given earlier about line styles. A file that follows the rules takes them only for styles the rules leave open. */
const answers = (rules: boolean, more: Record<string, Role> = {}) => Object.fromEntries(Object.entries({ ...remembered(), ...more }).filter(([key]) => { const [color, dash, ...layer] = key.split('|'); return !rules || classify(color, dash ? dash.split(' ').map(Number) : [], layer.join('|')).unsure }))

export async function safeToReplace() {
  const { dirty, past, origin, file, name } = get()
  if (!dirty || (origin && !past.length && !file)) return true // a new template box nobody has touched takes one click to make again
  const pick = await desk().ask('Save this box first?', `“${name}” has changes that are not saved.`, ['Save', 'Don’t Save', 'Cancel'])
  return pick === 0 ? await save() : pick === 1
}

let opening = 0
export async function openFile(file: string) {
  if (!(await safeToReplace())) return
  const lost = get().dirty ? null : lostDraft() // from a session that crashed; loading anything else would erase it
  if (lost) {
    const pick = await desk().ask(`Recover “${lost.name}” first?`, 'It has changes from last time that were never saved. Opening the file discards them.', ['Recover', 'Open the File', 'Cancel'])
    if (pick === 0) return recover()
    if (pick === 2) return get().doc.segs.length ? undefined : set({ dialog: 'new' })
  }
  const mine = ++opening
  try {
    const { raw, ours, rules } = await parse(file)
    if (mine !== opening) return // a later file was opened meanwhile
    if (!raw.strokes.length) return toast(`No stroked lines were found on page 1 of ${filename(file)}. Filled shapes and images are not read as a dieline.`, true)
    const { doc, patch, hasBlock } = understand(raw, answers(rules), true)
    load(doc, { ...patch, showBlock: hasBlock, file, name: base(file), foreign: !ours })
    await desk().watch(file)
  } catch (e) { toast(`Could not open ${filename(file)}: ${message(e)}`, true) }
}

/** Where the timeline should stand after a re-read. A closed box stays closed even when it has gained or lost folds. */
const foldedAs = () => { const { t, plan } = get(); return t === plan.packed ? {} : { t } }

let ownWrite = 0
/** Re-read the open file after another app saved it. Keeps the view and the fold position. */
export async function reload(tries = 4): Promise<void> {
  const { file, fit, session, doc: seen } = get()
  if (!file) return
  try {
    const { raw, ours, rules } = await parse(file)
    if (get().session !== session) return
    if (get().doc !== seen) return set({ stale: true, foreign: true }) // edited while the file was being read
    const { doc, patch } = understand(raw, answers(rules, get().roles))
    load(doc, { ...patch, file, name: base(file), foreign: !ours, fit, dialog: get().dialog, ghost: get().ghost, ...foldedAs() })
    toast('Reloaded from disk.')
  } catch (e) {
    // The other app may still be writing
    if (tries) { await new Promise(r => setTimeout(r, 400)); return get().session === session ? reload(tries - 1) : undefined }
    toast(`The file changed but could not be read: ${message(e)}`, true)
  }
}

/** Change what a line style in the opened file means. */
export function setRole(key: string, role: Role) {
  const s = get()
  if (!s.raw) return
  const roles = { ...s.roles, [key]: role }
  // Only a style the rules leave open is worth remembering: solid black is a cut everywhere but in this file
  const row = s.styles.find(r => r.key === key)
  if (row && classify(row.color, row.dash, row.layer).unsure) localStorage.setItem('roles', JSON.stringify({ ...remembered(), [key]: role }))
  const was = understand(s.raw, s.roles).doc, { doc, patch } = understand(s.raw, roles)
  // Numbers changed since opening stay; the rest is read afresh, as a label may now describe one part only
  for (const k of ['board', 'material', 'grain', 'block', 'blockPos'] as const) if (JSON.stringify(s.doc[k]) !== JSON.stringify(was[k])) Object.assign(doc, { [k]: s.doc[k] })
  load(doc, { ...patch, file: s.file, name: s.name, foreign: s.foreign, fit: s.fit, ghost: s.ghost, dirty: s.dirty, ...foldedAs() }) // an answer is not an edit: it is asked for again, or remembered
}
/** Say how long one unit of the file is, when the file does not. */
export function setUnit(per: number) {
  const s = get(); if (!s.raw) return
  const { doc, patch } = understand(rescale(s.raw, per), s.roles)
  load({ ...doc, ...(!patch.origin && { board: s.doc.board, material: s.doc.material, grain: s.doc.grain, block: s.doc.block, blockPos: s.doc.blockPos }) }, { ...patch, file: s.file, name: s.name, foreign: s.foreign, ghost: s.ghost, dirty: s.dirty, sized: s.sized, showBlock: s.showBlock, ...foldedAs() })
}
/** Forget an answer given for another file, and ask again. */
export function forgetRole(key: string) {
  const { [key]: _, ...rest } = remembered(); localStorage.setItem('roles', JSON.stringify(rest))
  const s = get(); if (!s.raw) return
  const { [key]: __, ...roles } = s.roles, { doc, patch } = understand(s.raw, roles)
  load(doc, { ...patch, file: s.file, name: s.name, foreign: s.foreign, fit: s.fit, ghost: s.ghost, dirty: s.dirty, ...foldedAs() })
}
/** What still needs a look, said at the last moment before a file leaves the app. */
const open = () => { const n = issues(get()).filter(i => i.bad).length; return n ? `. Check still shows ${n} problem${n > 1 ? 's' : ''}` : '' }
/** What the file cannot say in its lines. */
const extras = () => { const { origin, sized } = get(); return { ...(origin && { template: templateLabel(origin.id, origin.spec) }), noBlock: !sized } }

export async function save(as = false): Promise<boolean> {
  const s = get()
  if (!s.doc.segs.length) { toast('Draw something first.', true); return false }
  let file = as || !s.file || !/\.pdf$/i.test(s.file) ? null : s.file
  if (file && s.foreign) {
    const pick = await desk().ask('Replace the file from the other app?', `“${s.name}” was last saved by another app. Saving over it keeps the lines and labels, and drops anything else in it such as artwork or layers.`, ['Save a Copy…', 'Replace', 'Cancel'])
    if (pick === 2) return false
    if (pick === 0) file = null
  }
  file ??= await desk().chooseSave(s.file && !as ? `${s.name} dieline.pdf` : `${s.name}.pdf`, 'pdf')
  if (!file) return false
  try {
    const { doc, session } = get(), data = await writePdf(doc, base(file), stage.snapshots(), true, extras())
    ownWrite = Date.now()
    await desk().write(file, data)
    ownWrite = Date.now()
    if (get().session !== session) return true // another drawing was opened meanwhile
    // Edits made while the file was being written stay marked as unsaved
    set({ file, name: base(file), foreign: false, stale: false, dirty: get().doc !== doc })
    if (!get().dirty) dropDraft()
    await desk().watch(file)
    const odd = unprintable(doc)
    toast(`Saved ${filename(file)}${odd.length ? `. A PDF cannot hold every letter of “${odd.join('”, “')}”, so those show as _ when it is opened again` : ''}${open()}`, !!odd.length || !!open())
    return true
  } catch (e) { toast(`Could not save: ${message(e)}`, true); return false }
}

async function exportAs(kind: 'glb' | 'obj' | 'stl' | 'dxf' | 'svg' | 'png' | 'a4' | 'letter') {
  const { sheet, doc, plan } = get(), paper = kind === 'a4' || kind === 'letter'
  if (!sheet.parts.length) return toast('There is no closed panel to export yet.', true)
  if (kind === 'dxf' || kind === 'svg') {
    const uncut = issues(get()).find(i => /outer edges are marked/.test(i.text))
    if (uncut) { const pick = await desk().ask('The outline is not marked as a cut', `${uncut.text}.`, ['Make It Cut', 'Export Anyway', 'Cancel']); if (pick === 2) return; if (pick === 0) { uncut.fixes![0][1](); return exportAs(kind) } }
  }
  const file = await desk().chooseSave(`${get().name}${kind === 'dxf' || kind === 'svg' ? ' cutting' : paper ? ' paper template' : ''}.${paper ? 'pdf' : kind}`, paper ? 'pdf' : kind)
  if (!file) return
  try { await desk().write(file, kind === 'dxf' ? new TextEncoder().encode(writeDxf(doc, plan.layers)) : kind === 'svg' ? new TextEncoder().encode(writeSvg(doc, plan.layers)) : kind === 'png' ? stage.picture() : kind === 'a4' || kind === 'letter' ? await tile(await writePdf(doc, get().name, [], false, extras()), kind) : await stage.export(kind)); if (kind === 'dxf' || kind === 'svg') set({ dialog: 'guide' }); toast(`Exported ${filename(file)}${open()}`, !!open()) } catch (e) { toast(`Could not export: ${message(e)}`, true) }
}

Object.assign(drawing, {
  open: async () => { const f = await desk().choose(); if (f) await openFile(f) },
  save: () => save(), 'save-as': () => save(true),
  'save-close': async () => { if (await save()) await desk().close() }, 'discard-close': async () => { dropDraft(); await desk().close() },
  illustrator: async () => {
    if ((get().dirty || !get().file) && !(await save())) return
    try {
      const { file, doc, name, foreign } = get()
      // With more than one page Illustrator stops to ask which one, and drops the rest on saving. Hand it page 1 only.
      if (!foreign) { ownWrite = Date.now(); await desk().write(file!, await writePdf(doc, name, [], false, extras())); ownWrite = Date.now(); await desk().watch(file!) }
      await desk().illustrator(file!); toast('Save in Illustrator and the box updates here. Save here to add the assembly pages again.')
    } catch (e) { toast(message(e), true) }
  },
  reveal: () => (get().file ? desk().reveal(get().file!) : toast('Save the box first.')),
  ...Object.fromEntries((['glb', 'obj', 'stl', 'dxf', 'svg', 'png', 'a4', 'letter'] as const).map(k => [`export-${k}`, () => exportAs(k)])),
  'compare-file': async () => {
    const f = await desk().choose()
    if (!f) return
    try { const { raw, rules } = await parse(f); compare(interpret(raw, answers(rules)).doc, base(f)) } catch (e) { toast(`Could not open ${filename(f)}: ${message(e)}`, true) }
  },
})
export function onChanged(file: string) {
  if (file !== get().file || Date.now() - ownWrite < 1500) return
  get().dirty ? set({ stale: true, foreign: true }) : void reload() // the version on disk is now someone else's: ask before replacing it
}

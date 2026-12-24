import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { readDxf, writeDxf, writeSvg } from '../core/cutfile'
import { classify, interpret, type Raw, type Role } from '../core/interpret'
import { readPdf } from '../core/pdf-read'
import { unprintable, writePdf } from '../core/pdf-write'
import { compare, drawing, dropDraft, get, load, lostDraft, recover, set, toast } from './store'
import { readSvg } from './svg-read'
import { stage } from './stage'

declare global {
  interface Window {
    desk?: {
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
const base = (f: string) => f.split('/').pop()!.replace(/\.(pdf|ai|svg|dxf)$/i, '')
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
function understand(raw: Raw, roles: Record<string, Role>) {
  const r = interpret(raw, roles), now = get().doc
  if (!r.hasBoard) Object.assign(r.doc, { board: now.board, material: now.material, grain: now.grain })
  if (!r.hasBlock) { r.doc.block = now.block; r.doc.blockPos = now.blockPos }
  const notes = r.hasBlock ? r.warnings : [...r.warnings, 'No block size in this file. Set one under Board and block, then turn on Block to check the fit.']
  return { doc: r.doc, hasBlock: r.hasBlock, patch: { raw, roles, styles: r.styles, notes } }
}
const remembered = (): Record<string, Role> => { try { return JSON.parse(localStorage.getItem('roles') ?? '{}') } catch { return {} } }
/** Answers given earlier about line styles. A file that follows the rules takes them only for styles the rules leave open. */
const answers = (rules: boolean, more: Record<string, Role> = {}) => Object.fromEntries(Object.entries({ ...remembered(), ...more }).filter(([key]) => { const [color, dash, ...layer] = key.split('|'); return !rules || classify(color, dash ? dash.split(' ').map(Number) : [], layer.join('|')).unsure }))

export async function safeToReplace() { return !get().dirty || (await desk().ask('Discard unsaved changes?', `“${get().name}” has changes that are not saved.`, ['Discard', 'Cancel'])) === 0 }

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
    if (!raw.strokes.length) return toast(`No stroked lines were found on page 1 of ${file.split('/').pop()}. Filled shapes and images are not read as a dieline.`, true)
    const { doc, patch, hasBlock } = understand(raw, answers(rules))
    load(doc, { ...patch, showBlock: hasBlock, file, name: base(file), foreign: !ours })
    await desk().watch(file)
  } catch (e) { toast(`Could not open ${file.split('/').pop()}: ${message(e)}`, true) }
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
    load(doc, { ...patch, file, name: base(file), foreign: !ours, fit, dialog: get().dialog, ...foldedAs() })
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
  localStorage.setItem('roles', JSON.stringify({ ...remembered(), [key]: role }))
  const was = understand(s.raw, s.roles).doc, { doc, patch } = understand(s.raw, roles)
  // Numbers changed since opening stay; the rest is read afresh, as a label may now describe one part only
  for (const k of ['board', 'material', 'grain', 'block', 'blockPos'] as const) if (JSON.stringify(s.doc[k]) !== JSON.stringify(was[k])) Object.assign(doc, { [k]: s.doc[k] })
  load(doc, { ...patch, file: s.file, name: s.name, foreign: s.foreign, fit: s.fit, dirty: true, ...foldedAs() })
}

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
    const { doc, session } = get(), data = await writePdf(doc, base(file), stage.snapshots())
    ownWrite = Date.now()
    await desk().write(file, data)
    ownWrite = Date.now()
    if (get().session !== session) return true // another drawing was opened meanwhile
    // Edits made while the file was being written stay marked as unsaved
    set({ file, name: base(file), foreign: false, stale: false, dirty: get().doc !== doc })
    if (!get().dirty) dropDraft()
    await desk().watch(file)
    const odd = unprintable(doc)
    toast(`Saved ${file.split('/').pop()}${odd.length ? `. A PDF cannot hold every letter of “${odd.join('”, “')}”, so those show as _ when it is opened again` : ''}`, !!odd.length)
    return true
  } catch (e) { toast(`Could not save: ${message(e)}`, true); return false }
}

export async function exportAs(kind: 'glb' | 'obj' | 'stl' | 'dxf' | 'svg') {
  const { sheet, doc, plan } = get()
  if (!sheet.parts.length) return toast('There is no closed panel to export yet.', true)
  const file = await desk().chooseSave(`${get().name}${kind === 'dxf' || kind === 'svg' ? ' cutting' : ''}.${kind}`, kind)
  if (!file) return
  try { await desk().write(file, kind === 'dxf' ? new TextEncoder().encode(writeDxf(doc, plan.layers)) : kind === 'svg' ? new TextEncoder().encode(writeSvg(doc, plan.layers)) : await stage.export(kind)); toast(`Exported ${file.split('/').pop()}`) } catch (e) { toast(`Could not export: ${message(e)}`, true) }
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
      if (!foreign) { ownWrite = Date.now(); await desk().write(file!, await writePdf(doc, name, [], false)); ownWrite = Date.now(); await desk().watch(file!) }
      await desk().illustrator(file!); toast('Save in Illustrator and the box updates here. Save here to add the assembly pages again.')
    } catch (e) { toast(message(e), true) }
  },
  reveal: () => (get().file ? desk().reveal(get().file!) : toast('Save the box first.')),
  ...Object.fromEntries((['glb', 'obj', 'stl', 'dxf', 'svg'] as const).map(k => [`export-${k}`, () => exportAs(k)])),
  'compare-file': async () => {
    const f = await desk().choose()
    if (!f) return
    try { const { raw, rules } = await parse(f); compare(interpret(raw, answers(rules)).doc, base(f)) } catch (e) { toast(`Could not open ${f.split('/').pop()}: ${message(e)}`, true) }
  },
})
export function onChanged(file: string) {
  if (file !== get().file || Date.now() - ownWrite < 1500) return
  get().dirty ? set({ stale: true, foreign: true }) : void reload() // the version on disk is now someone else's: ask before replacing it
}

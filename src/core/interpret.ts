import { buildSheet, faceAt, project } from './sheet'
import { MATERIALS, material } from './materials'
import { dist, emptyDoc, isFold, lerp, newId, type Doc, type Kind, type Mark, type Method, type Pt, type Seg, type V3 } from './types'

/** What a file contains before any meaning is given to it. Millimetres, y up. */
export interface Raw {
  strokes: { color: string; dash: number[]; layer: string; pieces: Pt[][] }[] // a piece has 2 points (line) or 4 (curve)
  texts: { text: string; at: Pt }[]
  /** Set when the file does not state its unit: the millimetres one unit was taken for */
  guess?: number
}
/** The same drawing with its unit taken for another length. */
export function rescale(raw: Raw, per: number): Raw {
  const k = per / (raw.guess ?? per), f = (p: Pt): Pt => [p[0] * k, p[1] * k]
  return { strokes: raw.strokes.map(s => ({ ...s, dash: s.dash.map(d => d * k), pieces: s.pieces.map(p => p.map(f)) })), texts: raw.texts.map(t => ({ ...t, at: f(t.at) })), guess: per }
}
export type Role = Kind | 'ignore'
export interface StyleRow { key: string; color: string; dash: number[]; layer: string; count: number; role: Role; unsure: boolean; /** Answered by what was chosen for another file */ again?: boolean }
export interface Reading { doc: Doc; styles: StyleRow[]; warnings: string[]; hasBoard: boolean; hasBlock: boolean; template?: { name: string; clearance: number; insert: number; pad: number } }

const byDash = (dash: number[]): Kind => {
  const d = dash.filter((v, i) => v > 0 || i % 2 === 0)
  if (!d.length || d.every(v => v === 0)) return 'cut'
  if (d.length >= 4) return 'mountain'
  return d[0] <= 0.75 ? 'perf' : 'valley'
}

/** Decide what a line style means: layer name first, then colour, then dash pattern. */
export function classify(color: string, dash: number[], layer: string): { role: Role; unsure: boolean } {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), chroma = hi - lo
  const hue = !chroma ? 0 : (60 * (hi === r ? (g - b) / chroma : hi === g ? 2 + (b - r) / chroma : 4 + (r - g) / chroma) + 360) % 360
  const grey = chroma < 0.2, look = byDash(dash), red = !grey && (hue < 20 || hue > 345), name = layer.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  const sure = (role: Role) => ({ role, unsure: false })
  if (/^(notes?|dim(ension)?s?|legend|guides?|annotations?|artwork|text|labels?)$|^extra /.test(name)) return sure('ignore')
  if (/^(cuts?|cut ?(lines?|contour)|die ?cut|outline|knife|trim)$/.test(name)) return sure('cut')
  if (/^((crease|halfcut|vgroove|placement) )?mountain( ?folds?)?$/.test(name)) return sure('mountain')
  if (/^((crease|halfcut|vgroove|placement) )?valley( ?folds?)?$/.test(name)) return sure('valley')
  if (/^(perf|perforations?|tear)$/.test(name)) return sure('perf')
  if (/^(add|add ?ons?|placement|reinforcements?|stickers?|tape|glued?)$/.test(name)) return sure('add')
  if (/^(peel|peeled)$/.test(name)) return sure('peel')
  if (/^(creases?|folds?|scores?|(crease|fold|score) ?lines?)$/.test(name)) return sure(red || look === 'mountain' ? 'mountain' : 'valley')
  if (grey) return sure(lo < 0.45 ? look : 'ignore')
  // Outlines of added and peeled areas are dashed; the same colours drawn solid are somebody else's convention
  if (look !== 'cut' && hue >= 20 && hue < 45) return sure('add')
  if (look !== 'cut' && hue > 285 && hue <= 345) return sure('peel')
  const role: Kind | null = red ? 'mountain' : hue > 180 && hue < 265 ? 'valley' : hue > 80 && hue < 170 ? 'perf' : null
  // A solid coloured line could be a cut in another house style, so say so
  return role ? { role, unsure: look === 'cut' } : { role: 'ignore', unsure: true }
}

/** Pull the known words out of a label; what is left over is the material name. */
function details(text: string, sided = true): { t?: number; side?: 'inside' | 'outside'; step?: number; grain?: number; material?: string } {
  const out: ReturnType<typeof details> = {}
  const take = (re: RegExp, f: (m: RegExpMatchArray) => void) => { const m = text.match(re); if (m) { f(m); text = text.replace(re, ' ') } }
  take(/\bGRAIN\s*(-?\d+(?:\.\d+)?)\s*°?/i, m => (out.grain = +m[1])); take(/#\s*(\d+)/, m => (out.step = +m[1]))
  take(/(\d+(?:\.\d+)?)\s*mm\b/i, m => { if (+m[1] > 0) out.t = +m[1] }); if (sided) take(/\b(INSIDE|OUTSIDE)\b(?!.*\b(?:INSIDE|OUTSIDE)\b)/i, m => (out.side = m[1].toLowerCase() as 'inside'))
  const rest = text.replace(/\s+/g, ' ').trim()
  if (rest) out.material = material(rest).name
  return out
}

const NUM = '(-?\\d+(?:\\.\\d+)?)', TRIPLE = `${NUM}\\s*,\\s*${NUM}\\s*,\\s*${NUM}`
// Strict, so that a designer's own note such as "Base tray" is never taken for an instruction
const BASE = new RegExp(`^BASE((?:\\s*@\\s*${TRIPLE})?(?:\\s*R\\s*${TRIPLE})?(?:\\s*VIA\\s*[XYZ])?(?:\\s*#\\s*\\d+)?)$`, 'i')
const triple = (m: RegExpMatchArray | null, from = 1): V3 | undefined => (m ? [+m[from], +m[from + 1], +m[from + 2]] : undefined)

/** For files that give a thickness but no material */
const nearestBoard = (t: number) => MATERIALS.filter(m => m.use === 'board').reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).name

export function interpret(raw: Raw, roles: Record<string, Role> = {}): Reading {
  const doc = emptyDoc(), warnings: string[] = [], styles = new Map<string, StyleRow>()
  const boards: ({ at: Pt } & ReturnType<typeof details>)[] = []
  let curved = 0, hasBoard = false, hasBlock = false, drawn: number | undefined, template: Reading['template']
  for (const s of raw.strokes) {
    const key = [s.color, s.dash.map(d => d.toFixed(1)).join(' '), s.layer].join('|')
    let row = styles.get(key)
    if (!row) { const c = classify(s.color, s.dash, s.layer); styles.set(key, (row = { key, color: s.color, dash: s.dash, layer: s.layer, count: 0, role: roles[key] ?? c.role, unsure: !(key in roles) && c.unsure })) }
    row.count++
    if (row.role === 'ignore') continue
    for (const piece of s.pieces) {
      const p = piece.map(v => v.map(n => Math.round(n * 1000) / 1000) as Pt) // PDF readers hand back 32-bit noise
      const q = p[p.length - 1]
      if (dist(p[0], q) < 0.001 && p.length === 2) continue
      const kind = row.role, bent = p.length === 4 && !(isFold(kind) && [p[1], p[2]].every(c => project(c, p[0], q)[1] < 0.01)) // a straight fold drawn with handles is still straight
      if (bent && isFold(kind)) curved++
      doc.segs.push({ id: newId(), kind, p: p[0], q, ...(bent && { c: [p[1], p[2]] as [Pt, Pt] }) })
    }
  }
  if (curved) warnings.push(`${curved} curved fold line${curved > 1 ? 's' : ''} kept flat. Only straight lines can fold.`)

  const folds = doc.segs.filter(s => isFold(s.kind))
  for (const { text, at } of raw.texts) {
    const t = text.trim()
    let m: RegExpMatchArray | null
    if (t && (m = t.match(/^(?:(\d+(?:\.\d+)?)\s*°)?\s*(?:#\s*(\d+))?\s*(HALFCUT|VGROOVE)?$/i))) {
      const near = folds.map(s => ({ s, d: project(at, s.p, s.q)[1], mid: dist(at, lerp(s.p, s.q, 0.5)) })).filter(x => x.d < 6).sort((a, b) => (Math.abs(a.d - b.d) > 0.2 ? a.d - b.d : a.mid - b.mid))[0]
      if (!near) { warnings.push(`Label “${t}” is not next to a fold line.`); continue }
      if (m[1]) { if (+m[1] <= 180) near.s.angle = +m[1]; else warnings.push(`Label “${t}”: a fold angle runs from 0° to 180°.`) }
      if (m[2]) near.s.step = +m[2]
      if (m[3]) near.s.method = m[3].toLowerCase() as Method
    } else if (/^GLUE$/i.test(t)) doc.marks.push({ id: newId(), type: 'glue', at })
    else if ((m = t.match(BASE))) {
      const pos = triple(m[1].match(new RegExp(`@\\s*${TRIPLE}`))), rot = triple(m[1].match(new RegExp(`R\\s*${TRIPLE}`, 'i'))), via = m[1].match(/VIA\s*([XYZ])/i)
      const mark: Mark = { id: newId(), type: 'base', at }
      if (pos) mark.pos = pos
      if (rot) mark.rot = rot
      if (via) mark.via = via[1].toLowerCase() as Mark['via']
      const step = m[1].match(/#\s*(\d+)/)
      if (step) mark.step = +step[1]
      doc.marks.push(mark)
    } else if ((m = t.match(/^TEAR(?:\s*#\s*(\d+))?$/))) doc.marks.push({ id: newId(), type: 'tear', at, ...(m[1] && { step: +m[1] }) })
    else if ((m = t.match(/^NAME\s+(.+)$/))) doc.marks.push({ id: newId(), type: 'name', at, text: m[1] })
    else if ((m = t.match(/^(ADD|PEEL)((?:\s.*)?)$/))) doc.marks.push({ id: newId(), type: m[1].toLowerCase() as 'add' | 'peel', at, ...details(m[2]) })
    else if ((m = t.match(/^TEMPLATE\s+(.+?),\s*clearance\s+(\d+(?:\.\d+)?)\s*mm(?:,\s*insert\s+(\d+(?:\.\d+)?)\s*mm)?(?:,\s*padding\s+(\d+(?:\.\d+)?)\s*mm)?$/))) template = { name: m[1], clearance: +m[2], insert: +(m[3] ?? 0), pad: +(m[4] ?? 0) }
    else if ((m = t.match(/^DRAWN FOR\s+(\d+(?:\.\d+)?)\s*mm$/))) drawn = +m[1]
    else if ((m = t.match(/^WEIGHT\s+(\d+(?:\.\d+)?)\s*g(?:,\s*STACK\s+(\d+))?$/))) doc.load = { g: +m[1], stack: +(m[2] ?? 1) }
    else if (/^BOARD\s+\d/i.test(t)) boards.push({ at, ...details(t.slice(5), false) })
    else if ((m = t.match(new RegExp(`^BLOCK\\s+${NUM}\\s*[x×]\\s*${NUM}\\s*[x×]\\s*${NUM}\\s*(?:mm)?(?:\\s*@\\s*${TRIPLE})?$`, 'i')))) {
      const size = triple(m)!
      if (size.every(v => v > 0)) { doc.block = size; hasBlock = true; if (m[4]) doc.blockPos = triple(m, 4)! }
    }
  }
  // On a panel, BOARD describes that part; anywhere else it describes the whole sheet
  if (boards.length) {
    const sheet = buildSheet(doc)
    for (const { at, t, material: name, grain } of boards) {
      if (faceAt(sheet, at)) doc.marks.push({ id: newId(), type: 'board', at, t, ...(name && { material: name }), ...(grain !== undefined && { grain }) })
      else { if (t) doc.board = t; doc.material = name ?? nearestBoard(doc.board); if (grain !== undefined) doc.grain = grain; hasBoard = true }
    }
    const only = doc.marks.filter(m => m.type === 'board')
    if (!hasBoard && sheet.parts.length === 1 && only[0]?.t) { doc.board = only[0].t; doc.material = only[0].material ?? nearestBoard(doc.board); if (only[0].grain !== undefined) doc.grain = only[0].grain; doc.marks = doc.marks.filter(m => m.type !== 'board'); hasBoard = true }
  }
  if (hasBoard) { doc.drawn = drawn ?? doc.board; doc.drawnIn = drawn === undefined ? doc.material : nearestBoard(drawn) }
  return { doc, styles: [...styles.values()].sort((a, b) => b.count - a.count), warnings, hasBoard, hasBlock, ...(template && { template }) }
}

const num = (v: number) => String(+v.toFixed(3))
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ')
const board = (t: number | undefined, name: string | undefined, grain: number | undefined) => join('BOARD', t !== undefined && `${num(t)} mm`, name, grain !== undefined && `GRAIN ${num(grain)}°`)
export const foldLabel = (s: Seg) => join(s.angle !== undefined && s.angle !== 90 && `${num(s.angle)}°`, s.step !== undefined && `#${s.step}`, s.method?.toUpperCase())
export function markLabel(m: Mark): string {
  const step = m.step !== undefined && `#${m.step}`
  switch (m.type) {
    case 'base': return join('BASE', m.pos?.some(Boolean) && `@${m.pos.map(num)}`, m.rot?.some(Boolean) && `R${m.rot.map(num)}`, m.via && m.via !== 'z' && `VIA ${m.via.toUpperCase()}`, step)
    case 'glue': return 'GLUE'
    case 'tear': return join('TEAR', step)
    case 'name': return `NAME ${m.text}`
    case 'board': return board(m.t, m.material, m.grain)
    // The thickness is always written, so that a number in the material's own name is not taken for it
    default: return join(m.type.toUpperCase(), (m.t !== undefined || (m.type === 'add' && m.material)) && `${num(m.t ?? material(m.material).t)} mm`, m.material, m.side?.toUpperCase(), step)
  }
}
export const boardLabel = (d: Doc) => board(d.board, d.material, d.grain)
/** What the lines were drawn for, when the board is another one now; and the load, when given */
export const extraLabels = (d: Doc) => [d.drawn !== undefined && Math.abs(d.drawn - d.board) > 0.01 && `DRAWN FOR ${num(d.drawn)} mm`, d.load && `WEIGHT ${num(d.load.g)} g, STACK ${d.load.stack}`].filter((s): s is string => !!s)
export const blockLabel = (d: Doc) => `BLOCK ${d.block.map(num).join(' x ')} mm${d.blockPos.some(Boolean) ? ` @${d.blockPos.map(num)}` : ''}`

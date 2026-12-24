import { project } from './sheet'
import { dist, emptyDoc, isFold, lerp, newId, type Doc, type Kind, type Mark, type Pt, type Seg, type V3 } from './types'

/** What a file contains before any meaning is given to it. Millimetres, y up. */
export interface Raw {
  strokes: { color: string; dash: number[]; layer: string; pieces: Pt[][] }[] // a piece has 2 points (line) or 4 (curve)
  texts: { text: string; at: Pt }[]
}
export type Role = Kind | 'ignore'
export interface StyleRow { key: string; color: string; dash: number[]; layer: string; count: number; role: Role; unsure: boolean }
export interface Reading { doc: Doc; styles: StyleRow[]; warnings: string[]; hasBoard: boolean; hasBlock: boolean }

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
  const grey = chroma < 0.2, look = byDash(dash), red = !grey && (hue < 20 || hue > 345), name = layer.trim().toLowerCase()
  const sure = (role: Role) => ({ role, unsure: false })
  if (/^(notes?|dim(ension)?s?|legend|guides?|annotations?|artwork|text|labels?)$/.test(name)) return sure('ignore')
  if (/^(cuts?|cut ?(lines?|contour)|die ?cut|outline|knife|trim)$/.test(name)) return sure('cut')
  if (/^mountain( ?folds?)?$/.test(name)) return sure('mountain')
  if (/^valley( ?folds?)?$/.test(name)) return sure('valley')
  if (/^(perf|perforations?|tear)$/.test(name)) return sure('perf')
  if (/^(creases?|folds?|scores?|(crease|fold|score) ?lines?)$/.test(name)) return sure(red || look === 'mountain' ? 'mountain' : 'valley')
  if (grey) return sure(lo < 0.45 ? look : 'ignore')
  const role: Kind | null = red ? 'mountain' : hue > 180 && hue < 265 ? 'valley' : hue > 80 && hue < 170 ? 'perf' : null
  // A solid coloured line could be a cut in another house style, so say so
  return role ? { role, unsure: look === 'cut' } : { role: 'ignore', unsure: true }
}

const NUM = '(-?\\d+(?:\\.\\d+)?)', TRIPLE = `${NUM}\\s*,\\s*${NUM}\\s*,\\s*${NUM}`
const triple = (m: RegExpMatchArray | null, from = 1): V3 | undefined => (m ? [+m[from], +m[from + 1], +m[from + 2]] : undefined)

export function interpret(raw: Raw, roles: Record<string, Role> = {}): Reading {
  const doc = emptyDoc(), warnings: string[] = [], styles = new Map<string, StyleRow>()
  let curved = 0, hasBoard = false, hasBlock = false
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
      let kind = row.role
      if (p.length === 4 && isFold(kind)) { curved++; kind = 'perf' }
      doc.segs.push({ id: newId(), kind, p: p[0], q, ...(p.length === 4 && { c: [p[1], p[2]] as [Pt, Pt] }) })
    }
  }
  if (curved) warnings.push(`${curved} curved fold line${curved > 1 ? 's' : ''} kept flat. Only straight lines can fold.`)

  const folds = doc.segs.filter(s => isFold(s.kind))
  for (const { text, at } of raw.texts) {
    const t = text.trim()
    let m: RegExpMatchArray | null
    if (t && (m = t.match(/^(?:(\d+(?:\.\d+)?)\s*°)?\s*(?:#\s*(\d+))?$/))) {
      const near = folds.map(s => ({ s, d: project(at, s.p, s.q)[1], mid: dist(at, lerp(s.p, s.q, 0.5)) })).filter(x => x.d < 6).sort((a, b) => (Math.abs(a.d - b.d) > 0.2 ? a.d - b.d : a.mid - b.mid))[0]
      if (!near) { warnings.push(`Label “${t}” is not next to a fold line.`); continue }
      if (m[1]) { if (+m[1] <= 180) near.s.angle = +m[1]; else warnings.push(`Label “${t}”: a fold angle runs from 0° to 180°.`) }
      if (m[2]) near.s.step = +m[2]
    } else if (/^GLUE$/i.test(t)) doc.marks.push({ id: newId(), type: 'glue', at })
    else if ((m = t.match(/^BASE\b(.*)$/i))) {
      const pos = triple(m[1].match(new RegExp(`@\\s*${TRIPLE}`))), rot = triple(m[1].match(new RegExp(`R\\s*${TRIPLE}`, 'i'))), via = m[1].match(/VIA\s*([XYZ])/i)
      const mark: Mark = { id: newId(), type: 'base', at }
      if (pos) mark.pos = pos
      if (rot) mark.rot = rot
      if (via) mark.via = via[1].toLowerCase() as Mark['via']
      doc.marks.push(mark)
    } else if ((m = t.match(/^BOARD\s+(\d+(?:\.\d+)?)\s*(?:mm)?$/i))) { if (+m[1] > 0) { doc.board = +m[1]; hasBoard = true } }
    else if ((m = t.match(new RegExp(`^BLOCK\\s+${NUM}\\s*[x×]\\s*${NUM}\\s*[x×]\\s*${NUM}\\s*(?:mm)?(?:\\s*@\\s*${TRIPLE})?$`, 'i')))) {
      const size = triple(m)!
      if (size.every(v => v > 0)) { doc.block = size; hasBlock = true; if (m[4]) doc.blockPos = triple(m, 4)! }
    }
  }
  return { doc, styles: [...styles.values()].sort((a, b) => b.count - a.count), warnings, hasBoard, hasBlock }
}

const num = (v: number) => String(+v.toFixed(3))
export const foldLabel = (s: Seg) => [s.angle !== undefined && s.angle !== 90 && `${num(s.angle)}°`, s.step !== undefined && `#${s.step}`].filter(Boolean).join(' ')
export const markLabel = (m: Mark) => (m.type === 'glue' ? 'GLUE' : ['BASE', m.pos?.some(Boolean) && `@${m.pos.map(num)}`, m.rot?.some(Boolean) && `R${m.rot.map(num)}`, m.via && m.via !== 'z' && `VIA ${m.via.toUpperCase()}`].filter(Boolean).join(' '))
export const boardLabel = (d: Doc) => `BOARD ${num(d.board)} mm`
export const blockLabel = (d: Doc) => `BLOCK ${d.block.map(num).join(' x ')} mm${d.blockPos.some(Boolean) ? ` @${d.blockPos.map(num)}` : ''}`

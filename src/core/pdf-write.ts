import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage, appendBezierCurve, closePath, lineTo, moveTo, popGraphicsState, pushGraphicsState, setDashPattern, setLineWidth, setStrokingRgbColor, stroke } from 'pdf-lib'
import { blockLabel, boardLabel, foldLabel, markLabel } from './interpret'
import { outlines } from './layers'
import { buildSheet, faceAt, inLoop } from './sheet'
import { STYLE, bounds, dist, isFold, lerp, mapSeg, pt, segPoints, type Doc, type Kind, type Pt, type Seg } from './types'

const rgbOf = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
const INK = rgb(0.25, 0.25, 0.25)

/** Join lines that share ends, so a cutter or Illustrator sees whole outlines rather than loose strokes. */
export function chains(segs: Seg[]): Seg[][] {
  const key = (p: Pt) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`, ends = new Map<string, Seg[]>(), left = new Set(segs)
  for (const s of segs) for (const p of [s.p, s.q]) ends.set(key(p), [...(ends.get(key(p)) ?? []), s])
  const flip = (s: Seg): Seg => ({ ...s, p: s.q, q: s.p, ...(s.c && { c: [s.c[1], s.c[0]] as [Pt, Pt] }) })
  const next = (p: Pt) => { const all = ends.get(key(p))!; const s = all.length === 2 ? all.find(x => left.has(x)) : undefined; if (s) left.delete(s); return s }
  const out: Seg[][] = []
  for (const s of segs) {
    if (!left.delete(s)) continue
    const chain = [s]
    for (let n; (n = next(chain[chain.length - 1].q));) chain.push(key(n.p) === key(chain[chain.length - 1].q) ? n : flip(n))
    for (let n; (n = next(chain[0].p));) chain.unshift(key(n.q) === key(chain[0].p) ? n : flip(n))
    out.push(chain)
  }
  return out
}

/** Write the drawing at 1:1 following docs/DIELINE-RULES.md. Everything the reader needs is visible on page 1. */
export async function writePdf(doc: Doc, title: string, views: { image: Uint8Array; caption: string }[] = []): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  pdf.setTitle(title); pdf.setCreator('Packaging Composer')
  const b = bounds(doc.segs.length ? doc.segs.flatMap(segPoints) : [[0, 0], [100, 100]]), side = 18, foot = 46
  const W = Math.max(b.w + 2 * side, 215), H = b.h + side + 8 + foot, ox = (W - b.w) / 2 - b.x0, oy = foot + 8 - b.y0
  const page = pdf.addPage([pt(W), pt(H)]), move = (p: Pt): Pt => [p[0] + ox, p[1] + oy]
  const text = (s: string, x: number, y: number, size: number, f: PDFFont = font, on: PDFPage = page) => on.drawText(s, { x: pt(x), y: pt(y), size: pt(size), font: f, color: INK })
  /** Rules and legend samples are thin fills, never strokes, so they cannot be mistaken for the dieline. */
  const bar = (x: number, y: number, w: number, h: number, color = INK) => page.drawRectangle({ x: pt(x), y: pt(y), width: pt(w), height: pt(h), color })

  const drawPath = (chain: Seg[], kind: Kind) => {
    const c = chain.map(s => mapSeg(s, p => { const [x, y] = move(p); return [pt(x), pt(y)] })), closed = c.length > 2 && dist(c[0].p, c[c.length - 1].q) < 0.01
    page.pushOperators(pushGraphicsState(), setStrokingRgbColor(...rgbOf(STYLE[kind].color)), setLineWidth(pt(0.25)), setDashPattern(STYLE[kind].dash.map(pt), 0), moveTo(...c[0].p),
      ...c.map((s, i) => (s.c ? appendBezierCurve(...s.c[0], ...s.c[1], ...s.q) : closed && i === c.length - 1 ? closePath() : lineTo(...s.q))), ...(closed && c[c.length - 1].c ? [closePath()] : []), stroke(), popGraphicsState())
  }
  for (const kind of ['perf', 'valley', 'mountain'] as const) for (const s of doc.segs) if (s.kind === kind) drawPath([s], kind)
  for (const c of chains(doc.segs.filter(s => s.kind === 'cut'))) drawPath(c, 'cut')
  for (const kind of ['add', 'peel'] as const) {
    const lines = doc.segs.filter(s => s.kind === kind), done = new Set<Seg>()
    for (const o of outlines(lines)) { o.segs.forEach(s => done.add(s)); for (const c of chains(o.segs)) drawPath(c, kind) }
    for (const s of lines) if (!done.has(s)) drawPath([s], kind)
  }

  const placed: { at: Pt; r: number; w: number }[] = []
  /** Text centred exactly on a point: the reader matches labels by their centre. */
  const label = (s: string, at: Pt, angle: number, size: number) => {
    const w = font.widthOfTextAtSize(s, pt(size)), h = pt(size) * 0.7, c = Math.cos(angle), n = Math.sin(angle), pad = pt(0.5), [x, y] = move(at).map(pt)
    const corner = (u: number, v: number) => ({ x: x + u * c - v * n, y: y + u * n + v * c }), rotate = degrees((angle * 180) / Math.PI)
    page.drawRectangle({ ...corner(-w / 2 - pad, -h / 2 - pad), width: w + 2 * pad, height: h + 2 * pad, rotate, color: rgb(1, 1, 1) })
    page.drawText(s, { ...corner(-w / 2, -h / 2), size: pt(size), font, color: INK, rotate })
  }
  for (const s of doc.segs.filter(s => isFold(s.kind))) {
    const l = foldLabel(s)
    if (!l) continue
    let a = Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0]); if (a > Math.PI / 2 + 0.01) a -= Math.PI; if (a <= -Math.PI / 2 + 0.01) a += Math.PI
    const width = font.widthOfTextAtSize(l, 1), size = Math.max(1.2, Math.min(2.4, (dist(s.p, s.q) * 0.8) / width)), r = (width * size) / 2
    const at = [0.5, 0.35, 0.65, 0.2, 0.8].map(t => lerp(s.p, s.q, t)).find(p => placed.every(o => dist(o.at, p) > o.r + r)) ?? lerp(s.p, s.q, 0.5)
    placed.push({ at, r, w: Math.abs(Math.cos(a)) * r * 2 + 3 }); label(l, at, a, size)
  }
  // Labels on panels: moved aside when they would sit on top of each other, but never off what they describe
  const sheet = buildSheet(doc), loops = outlines(doc.segs.filter(s => s.kind === 'add' || s.kind === 'peel')).map(o => o.loop).sort((a, b) => a.length && b.length ? bounds(a).w * bounds(a).h - bounds(b).w * bounds(b).h : 0)
  for (const m of doc.marks) {
    const l = markLabel(m), patch = m.type === 'add' || m.type === 'peel', home = patch ? loops.find(o => inLoop(m.at, o)) : undefined, face = faceAt(sheet, m.at)
    const same = (p: Pt) => (patch ? !!home && inLoop(p, home) && loops.find(o => inLoop(p, o)) === home : !!face && faceAt(sheet, p) === face)
    const box = home ? bounds(home) : face ? bounds(face.loop.map(i => sheet.pts[i])) : { w: 99, h: 99 }, tall = box.h > box.w * 1.5, one = font.widthOfTextAtSize(l, 1)
    const size = Math.max(1.2, Math.min(2.6, (Math.max(box.w, box.h) * 0.85) / one, Math.min(box.w, box.h) * 0.6)), w = one * size
    const clear = (p: Pt) => placed.every(o => Math.abs(o.at[1] - p[1]) > (tall ? w / 2 : size) + 1.5 || Math.abs(o.at[0] - p[0]) > ((tall ? size : w) + o.w) / 2 + 2)
    const steps = [0, 4, -4, 8, -8, 13, -13, 19, -19, 27, -27], spots = steps.flatMap(y => [0, 12, -12, 25, -25].map((x): Pt => [m.at[0] + (tall ? y : x), m.at[1] + (tall ? x : y)]))
    const at = spots.find(p => same(p) && clear(p)) ?? m.at
    placed.push({ at, r: w / 2, w: tall ? size : w }); label(l, at, tall ? Math.PI / 2 : 0, size)
  }

  // Overall size
  const x0 = b.x0 + ox, y0 = b.y0 + oy, dim = (s: string, x: number, y: number, turn = false) => { const w = font.widthOfTextAtSize(s, pt(2.6)); page.drawText(s, { x: pt(x) - (turn ? 0 : w / 2), y: pt(y) - (turn ? w / 2 : 0), size: pt(2.6), font, color: INK, rotate: degrees(turn ? 90 : 0) }) }
  bar(x0, y0 + b.h + 6, b.w, 0.1); bar(x0, y0 + b.h + 4.5, 0.1, 3); bar(x0 + b.w, y0 + b.h + 4.5, 0.1, 3); dim(`${b.w.toFixed(1)} mm`, x0 + b.w / 2, y0 + b.h + 7.2)
  bar(x0 - 6, y0, 0.1, b.h); bar(x0 - 7.5, y0, 3, 0.1); bar(x0 - 7.5, y0 + b.h, 3, 0.1); dim(`${b.h.toFixed(1)} mm`, x0 - 7.2, y0 + b.h / 2, true)

  // Title block
  bar(side, foot - 4, W - 2 * side, 0.2)
  text(ascii(title), side, foot - 11, 4.2, bold)
  text(boardLabel(doc), side, foot - 18, 3); text(blockLabel(doc), side, foot - 23, 3)
  text('Scale 1:1. Drawn from the inside of the box.', side, foot - 30, 2.4)
  bar(side, foot - 36.5, 50, 0.6); bar(side, foot - 37.7, 0.2, 3); bar(side + 50, foot - 37.7, 0.2, 3); text('50 mm: measure this after printing', side + 53, foot - 37.2, 2.2)
  const legend = (['cut', 'valley', 'mountain', 'perf', 'add', 'peel'] as const).filter(k => (k !== 'add' && k !== 'peel') || doc.segs.some(s => s.kind === k))
  legend.forEach((k, i) => {
    const st = STYLE[k], x = 118, y = foot - 9 - i * (legend.length > 4 ? 4.4 : 6), color = rgb(...rgbOf(st.color)), pattern = st.dash.length ? st.dash : [16, 0]
    for (let at = 0, j = 0; at < 15.9; at += pattern[j++ % pattern.length]) if (j % 2 === 0) bar(x + at, y + 0.7, Math.min(pattern[j % pattern.length], 16 - at), 0.35, color)
    text(`${st.label}: ${st.hint}`, x + 19, y, 2.4)
  })
  text('Fold label: 120° is the fold angle (90 if absent), #2 is the fold order.', 118, foot - 35, 2.1)

  if (views.length) {
    const p2 = pdf.addPage([pt(297), pt(210)]), cols = 2, cw = 128, ch = 84
    text(ascii(`${title}: folding sequence`), 15, 197, 4.2, bold, p2)
    for (const [i, v] of views.slice(0, 4).entries()) {
      const img = await pdf.embedPng(v.image), k = Math.min(cw / img.width, ch / img.height), x = 15 + (i % cols) * (cw + 11), y = 105 - Math.floor(i / cols) * 95
      p2.drawImage(img, { x: pt(x), y: pt(y), width: pt(img.width * k), height: pt(img.height * k) })
      text(v.caption, x, y - 5, 2.8, font, p2)
    }
  }
  return pdf.save()
}

/** The standard PDF fonts cover Latin-1 only. */
const ascii = (s: string) => s.normalize('NFC').replace(/[^\x20-\x7e\xa0-\xff]/g, '_')

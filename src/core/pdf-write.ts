import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage, appendBezierCurve, closePath, lineTo, moveTo, popGraphicsState, pushGraphicsState, setDashPattern, setLineWidth, setStrokingRgbColor, stroke } from 'pdf-lib'
import { blockLabel, boardLabel, extraLabels, foldLabel, markLabel } from './interpret'
import { buildLayers, outlines } from './layers'
import { layOut, production } from './production'
import { buildSheet, chains, faceAt, inLoop, project } from './sheet'
import { STYLE, bounds, dist, isFold, lerp, mapSeg, pt, segPoints, type Doc, type Kind, type Pt, type Seg } from './types'

const rgbOf = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
const INK = rgb(0.25, 0.25, 0.25)

/** Write the drawing at 1:1 following docs/DIELINE-RULES.md. Everything the reader needs is visible on page 1. */
export async function writePdf(doc: Doc, title: string, views: { image: Uint8Array; caption: string }[] = [], cutList = true, more: { template?: string; /** The product size is not known, so none is written */ noBlock?: boolean } = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  pdf.setTitle(title); pdf.setCreator('Packaging Composer')
  const b = bounds(doc.segs.length ? doc.segs.flatMap(segPoints) : [[0, 0], [100, 100]]), side = 18, foot = 46
  /** Fold labels closer than this read as one: end to end they need a gap, side by side only their height. */
  const hits = (o: { at: Pt; r: number }, p: Pt, r: number, size: number, a: number) => { const dx = p[0] - o.at[0], dy = p[1] - o.at[1]; return Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) <= o.r + r + size && Math.abs(dy * Math.cos(a) - dx * Math.sin(a)) <= size * 1.2 + 0.6 }
  const placed: { at: Pt; r: number; w: number }[] = []
  /** Text centred exactly on a point: the reader matches labels by their centre. */
  const labels: { s: string; at: Pt; angle: number; size: number }[] = [], label = (s: string, at: Pt, angle: number, size: number) => void labels.push({ s, at, angle, size })
  for (const s of doc.segs.filter(s => isFold(s.kind))) {
    const l = foldLabel(s)
    if (!l) continue
    let a = Math.atan2(s.q[1] - s.p[1], s.q[0] - s.p[0]); if (a > Math.PI / 2 + 0.01) a -= Math.PI; if (a <= -Math.PI / 2 + 0.01) a += Math.PI
    const width = font.widthOfTextAtSize(l, 1), size = Math.max(0.8, Math.min(2.4, (dist(s.p, s.q) * 0.8) / width)) /* never the full length of its fold: touching labels read as one */, r = (width * size) / 2
    const mid = lerp(s.p, s.q, 0.5), beside = [3, -3, 4.5, -4.5].map((d): Pt => [mid[0] - Math.sin(a) * d, mid[1] + Math.cos(a) * d]).filter((p, i) => doc.segs.every(o => o === s || !isFold(o.kind) || project(p, o.p, o.q)[1] > [3, 3, 4.5, 4.5][i] + 0.05)) // no room along a short fold: step off it, still within its 6 mm
    const at = [...[0.5, 0.35, 0.65, 0.2, 0.8].map(t => lerp(s.p, s.q, t)), ...beside].find(p => placed.every(o => !hits(o, p, r, size, a))) ?? lerp(s.p, s.q, 0.5)
    placed.push({ at, r, w: Math.abs(Math.cos(a)) * r * 2 + 3 }); label(l, at, a, size)
  }
  // Labels on panels: moved aside when they would sit on top of each other, but never off what they describe
  const sheet = buildSheet(doc), loops = outlines(doc.segs.filter(s => s.kind === 'add' || s.kind === 'peel')).map(o => o.loop).sort((a, b) => a.length && b.length ? bounds(a).w * bounds(a).h - bounds(b).w * bounds(b).h : 0)
  for (const m of doc.marks) {
    const l = printable(markLabel(m)), patch = m.type === 'add' || m.type === 'peel', home = patch ? loops.find(o => inLoop(m.at, o)) : undefined, face = faceAt(sheet, m.at)
    const inside = (p: Pt) => (patch ? !!home && inLoop(p, home) && loops.find(o => inLoop(p, o)) === home : !!face && faceAt(sheet, p) === face)
    const same = (p: Pt) => [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].every(([x, y]) => inside([p[0] + x, p[1] + y])) // clear of the outline, whatever rounding does
    const box = home ? bounds(home) : face ? bounds(face.loop.map(i => sheet.pts[i])) : { w: 99, h: 99 }, tall = box.h > box.w * 1.5, one = font.widthOfTextAtSize(l, 1)
    const size = Math.max(1.2, Math.min(2.6, (Math.max(box.w, box.h) * 0.85) / one, Math.min(box.w, box.h) * 0.6)), w = one * size
    const clear = (p: Pt) => placed.every(o => Math.abs(o.at[1] - p[1]) > (tall ? w / 2 : size) + 1.5 || Math.abs(o.at[0] - p[0]) > ((tall ? size : w) + o.w) / 2 + 3)
    const steps = [0, 4, -4, 8, -8, 13, -13, 19, -19, 27, -27], spots = steps.flatMap(y => [0, 12, -12, 25, -25].map((x): Pt => [m.at[0] + (tall ? y : x), m.at[1] + (tall ? x : y)]))
    const at = spots.find(p => same(p) && clear(p)) ?? m.at
    placed.push({ at, r: w / 2, w: tall ? size : w }); label(l, at, tall ? Math.PI / 2 : 0, size)
  }

  // A label that ran off the page would lose letters on the way back in
  const reach = labels.map(l => { const w = font.widthOfTextAtSize(l.s, l.size) / 2 + 2, h = l.size / 2 + 2, c = Math.abs(Math.cos(l.angle)), n = Math.abs(Math.sin(l.angle)); return { x: l.at[0], y: l.at[1], w: c * w + n * h, h: n * w + c * h } })
  const left = Math.max(side, ...reach.map(l => b.x0 - l.x + l.w)), right = Math.max(side, ...reach.map(l => l.x + l.w - b.x1)), above = Math.max(side + 8, ...reach.map(l => l.y + l.h - b.y1)), below = Math.max(8, ...reach.map(l => b.y0 - l.y + l.h))
  const W = Math.max(b.w + left + right, 200), H = b.h + above + foot + below, ox = (W - b.w - left - right) / 2 + left - b.x0, oy = foot + below - b.y0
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

  const paint = (s: string, at: Pt, angle: number, size: number) => {
    const w = font.widthOfTextAtSize(s, pt(size)), h = pt(size) * 0.7, c = Math.cos(angle), n = Math.sin(angle), pad = pt(0.5), [x, y] = move(at).map(pt)
    const corner = (u: number, v: number) => ({ x: x + u * c - v * n, y: y + u * n + v * c }), rotate = degrees((angle * 180) / Math.PI)
    page.drawRectangle({ ...corner(-w / 2 - pad, -h / 2 - pad), width: w + 2 * pad, height: h + 2 * pad, rotate, color: rgb(1, 1, 1) })
    page.drawText(s, { ...corner(-w / 2, -h / 2), size: pt(size), font, color: INK, rotate })
  }
  for (const l of labels) paint(l.s, l.at, l.angle, l.size)

  // Overall size
  const x0 = b.x0 + ox, y0 = b.y0 + oy, dim = (s: string, x: number, y: number, turn = false) => { const w = font.widthOfTextAtSize(s, pt(2.6)); page.drawText(s, { x: pt(x) - (turn ? 0 : w / 2), y: pt(y) - (turn ? w / 2 : 0), size: pt(2.6), font, color: INK, rotate: degrees(turn ? 90 : 0) }) }
  bar(x0, y0 + b.h + 6, b.w, 0.1); bar(x0, y0 + b.h + 4.5, 0.1, 3); bar(x0 + b.w, y0 + b.h + 4.5, 0.1, 3); dim(`${b.w.toFixed(1)} mm`, x0 + b.w / 2, y0 + b.h + 7.2)
  bar(x0 - 6, y0, 0.1, b.h); bar(x0 - 7.5, y0, 3, 0.1); bar(x0 - 7.5, y0 + b.h, 3, 0.1); dim(`${b.h.toFixed(1)} mm`, x0 - 7.2, y0 + b.h / 2, true)

  // Title block
  bar(side, foot - 4, W - 2 * side, 0.2)
  text(printable(title), side, foot - 11, 4.2, bold)
  text(printable(boardLabel(doc)), side, foot - 17, 3); if (!more.noBlock) text(blockLabel(doc), side, foot - 21.5, 3)
  ;[...(more.template ? [more.template] : []), ...extraLabels(doc)].forEach((l, i) => text(l, i ? side + 48 * (i - 1) : side, foot - (more.template && !i ? 26 : 29.5), 2.4))
  text('Scale 1:1. Drawn from the inside of the box: good side of the board face down.', side, foot - 33, 2.4)
  bar(side, foot - 38.5, 100, 0.6); bar(side, foot - 39.7, 0.2, 3); bar(side + 100, foot - 39.7, 0.2, 3); text('Print at 100% (actual size), not "fit to page". This bar is then 100 mm long.', side, foot - 43.5, 2.4)
  const legend = (['cut', 'valley', 'mountain', 'perf', 'add', 'peel'] as const).filter(k => (k !== 'add' && k !== 'peel') || doc.segs.some(s => s.kind === k))
  legend.forEach((k, i) => {
    const st = STYLE[k], x = 118, y = foot - 9 - i * (legend.length > 4 ? 4.4 : 6), color = rgb(...rgbOf(st.color)), pattern = st.dash.length ? st.dash : [16, 0]
    for (let at = 0, j = 0; at < 15.9; at += pattern[j++ % pattern.length]) if (j % 2 === 0) bar(x + at, y + 0.7, Math.min(pattern[j % pattern.length], 16 - at), 0.35, color)
    text(`${st.label}: ${st.hint}`, x + 19, y, 2.4)
  })
  text('Fold label: 120° is the fold angle (90 if absent), #2 is the fold order.', 118, foot - 35, 2.1)

  // Folding and assembly, six pictures to a page
  for (let start = 0; start < views.length; start += 6) {
    const p2 = pdf.addPage([pt(297), pt(210)]), cw = 84, ch = 66
    text(printable(`${title}: folding sequence`), 15, 194, 4.2, bold, p2)
    for (const [i, v] of views.slice(start, start + 6).entries()) {
      const img = await pdf.embedPng(v.image), k = Math.min(cw / img.width, ch / img.height), x = 15 + (i % 3) * (cw + 7.5), y = 118 - Math.floor(i / 3) * 90
      p2.drawImage(img, { x: pt(x), y: pt(y), width: pt(img.width * k), height: pt(img.height * k) })
      const words = printable(v.caption).split(' '), rows = ['']
      for (const w of words) font.widthOfTextAtSize(`${rows[rows.length - 1]} ${w}`, pt(2.8)) > pt(cw) ? rows.push(w) : (rows[rows.length - 1] = `${rows[rows.length - 1]} ${w}`.trim())
      rows.slice(0, 3).forEach((r, n) => text(r, x, y - 5 - n * 4, 2.8, font, p2))
    }
  }

  // Cut list, with the glued-on pieces drawn 1:1 underneath
  const layers = buildLayers(doc, sheet)
  if (cutList && sheet.parts.length) {
    const list = production(doc, sheet, layers), out = layOut(doc, layers.patches, 260), low = Math.min(0, ...out.map(o => o.at[1])), table = 32 + list.rows.length * 5.5, W3 = Math.max(297, ...out.map(o => o.at[0] + o.w + 30)), H3 = Math.max(210, table + 22 - low + 18), p3 = pdf.addPage([pt(W3), pt(H3)])
    text(printable(`${title}: what to cut`), 15, H3 - 16, 4.2, bold, p3)
    const cols = [15, 60, 105, 130, 175, 195, 222], row = (cells: string[], y: number, f = font) => cells.forEach((c, i) => text(printable(c), cols[i], y, 2.8, f, p3))
    row(['Piece', 'Material', 'Thickness', 'Size, mm', 'Count', 'Area, cm²', 'Weight, g (est.)'], H3 - 26, bold)
    list.rows.forEach((r, i) => row([r.what, r.material, `${+r.t.toFixed(2)} mm`, `${r.w.toFixed(1)} x ${r.h.toFixed(1)}`, String(r.count), (r.area * r.count).toFixed(1), r.weight.toFixed(1)], H3 - 32 - i * 5.5))
    text(`Total ${list.weight.toFixed(0)} g. Cutting ${(list.cut / 1000).toFixed(2)} m, folding ${(list.fold / 1000).toFixed(2)} m.`, 15, H3 - 34 - list.rows.length * 5.5, 2.8, font, p3)
    for (const o of out) {
      for (const c of chains(o.segs)) {
        const q = c.map(s => mapSeg(s, p => [pt(p[0] + 15), pt(p[1] + H3 - table - 14)])), closed = dist(q[0].p, q[q.length - 1].q) < 0.01
        p3.pushOperators(pushGraphicsState(), setStrokingRgbColor(0, 0, 0), setLineWidth(pt(0.25)), moveTo(...q[0].p), ...q.map(s => (s.c ? appendBezierCurve(...s.c[0], ...s.c[1], ...s.q) : lineTo(...s.q))), ...(closed ? [closePath()] : []), stroke(), popGraphicsState())
      }
      text(printable(`${o.patch.material.name} ${+o.patch.t.toFixed(2)} mm`), o.at[0] + 15, o.at[1] + H3 - table - 18.5, 2.4, font, p3)
    }
  }
  return pdf.save()
}

/** The standard PDF fonts cover Western European letters only (WinAnsi); anything else would stop the file from being written. */
export const printable = (s: string) => s.normalize('NFC').replace(/[^\x20-\x7e\xa1-\xac\xae-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu, c => (/\s/.test(c) ? ' ' : '_'))
/** Names in a drawing that lose letters on the way into a PDF. */
export const unprintable = (doc: Doc) => [...new Set([doc.material, ...doc.marks.flatMap(m => [m.text, m.material])])].filter((s): s is string => !!s && printable(s).replace(/\s/g, '') !== s.normalize('NFC').replace(/\s/g, ''))

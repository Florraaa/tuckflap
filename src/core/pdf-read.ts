import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import type { Raw } from './interpret'
import { mm, type Pt } from './types'

type M = number[]
const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

/** Read stroked lines and text from page 1. Fills, images and clipping are not part of the dieline. */
export async function readPdf(pdf: PDFDocumentProxy, OPS: Record<string, number>): Promise<Raw> {
  const page = await pdf.getPage(1), ops = await page.getOperatorList(), layers = await pdf.getOptionalContentConfig()
  // As shown on screen, so a turned page keeps its left and right; then y up again
  const view = page.getViewport({ scale: 1 }), turn = mul([1, 0, 0, -1, 0, view.height], view.transform), k = mm(1)
  const strokeOps = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  const closing = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke])
  let gs = { m: turn, color: '#000000', dash: [] as number[] }
  const stack: (typeof gs)[] = [], content: { name: string; hidden: boolean }[] = [], hides: boolean[] = [], raw: Raw = { strokes: [], texts: [] }

  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i]
    if (fn === OPS.save) stack.push({ ...gs })
    else if (fn === OPS.restore) gs = stack.pop() ?? gs
    else if (fn === OPS.transform) gs.m = mul(gs.m, [...a])
    else if (fn === OPS.paintFormXObjectBegin) { stack.push({ ...gs }); if (a[0]) gs.m = mul(gs.m, [...a[0]]) }
    else if (fn === OPS.paintFormXObjectEnd) gs = stack.pop() ?? gs
    else if (fn === OPS.setStrokeRGBColor) gs.color = a[0]
    else if (fn === OPS.setDash) gs.dash = [...a[0]]
    else if (fn === OPS.setGState) { for (const [key, v] of a[0]) if (key === 'D') gs.dash = [...v[0]] }
    else if (fn === OPS.beginMarkedContent) content.push({ name: '', hidden: false })
    else if (fn === OPS.beginMarkedContentProps) {
      const oc = a[0] === 'OC' ? a[1] : null, group = oc?.id ? layers.getGroup(oc.id) : null
      content.push({ name: group?.name ?? '', hidden: !!oc && !layers.isVisible(oc) }); if (oc) hides.push(content.at(-1)!.hidden)
    } else if (fn === OPS.endMarkedContent) content.pop()
    else if (fn === OPS.constructPath && strokeOps.has(a[0]) && a[1][0] && !content.some(c => c.hidden)) {
      const d = a[1][0] as Float32Array, pieces: Pt[][] = [], at = (j: number): Pt => { const [x, y] = [d[j], d[j + 1]], m = gs.m; return [(m[0] * x + m[2] * y + m[4]) * k, (m[1] * x + m[3] * y + m[5]) * k] }
      let cur: Pt = [0, 0], start: Pt = [0, 0]
      const line = (q: Pt) => { pieces.push([cur, q]); cur = q }
      for (let j = 0; j < d.length;) switch (d[j++]) {
        case 0: cur = start = at(j); j += 2; break
        case 1: line(at(j)); j += 2; break
        case 2: pieces.push([cur, at(j), at(j + 2), at(j + 4)]); cur = at(j + 4); j += 6; break
        case 3: { const c = at(j), q = at(j + 2), mix = (e: Pt): Pt => [e[0] + ((c[0] - e[0]) * 2) / 3, e[1] + ((c[1] - e[1]) * 2) / 3]; pieces.push([cur, mix(cur), mix(q), q]); cur = q; j += 4; break }
        case 4: line(start); break
      }
      if (closing.has(a[0])) line(start)
      const scale = Math.sqrt(Math.abs(gs.m[0] * gs.m[3] - gs.m[1] * gs.m[2])) * k
      raw.strokes.push({ color: gs.color, dash: gs.dash.map(v => v * scale), layer: content.findLast(c => c.name)?.name ?? '', pieces })
    }
  })

  // Rejoin text that an editor split into runs along one baseline
  type Run = { text: string; x: number; y: number; dx: number; dy: number; w: number; size: number }
  const runs: Run[] = []
  // Text only says that it is on some layer, so its layers are matched with the drawing's by order
  const items = (await page.getTextContent({ includeMarkedContent: true })).items as (TextItem | { type: string; tag?: string })[], known = items.filter(it => 'type' in it && it.tag === 'OC').length === hides.length, open: boolean[] = []
  let nth = 0
  for (const it of items) {
    if ('type' in it) { it.type === 'endMarkedContent' ? open.pop() : open.push(it.tag === 'OC' && known && hides[nth++]); continue }
    if (!it.str.trim() || open.some(Boolean)) continue
    const [a, b, , , x, y] = mul(turn, it.transform), width = it.width * (page.userUnit ?? 1), size = Math.hypot(a, b) || it.height, dx = a / size, dy = b / size, last = runs[runs.length - 1]
    if (last && Math.abs(last.dx - dx) + Math.abs(last.dy - dy) < 0.01) {
      const along = (x - last.x) * dx + (y - last.y) * dy - last.w, off = Math.abs((y - last.y) * dx - (x - last.x) * dy)
      const fresh = (/^(\d+(\.\d+)?\s*°|(BASE|GLUE|TEAR|NAME|ADD|PEEL|BOARD|BLOCK|TEMPLATE|DRAWN|WEIGHT)\b)/.test(it.str) && !/\b(GRAIN|NAME)$/.test(last.text.trim())) || (/^#/.test(it.str) && last.text.includes('#')) // a label of its own, however close
      if (off < size * 0.2 && along > -size * 0.3 && along < size && !(fresh && along > size * 0.12)) { last.text += (along > size * 0.12 ? ' ' : '') + it.str; last.w += along + width; continue }
    }
    runs.push({ text: it.str, x, y, dx, dy, w: width, size })
  }
  raw.texts = runs.map(r => ({ text: r.text.replace(/\s+/g, ' '), at: [(r.x + (r.dx * r.w) / 2 - r.dy * r.size * 0.35) * k, (r.y + (r.dy * r.w) / 2 + r.dx * r.size * 0.35) * k] }))
  return raw
}

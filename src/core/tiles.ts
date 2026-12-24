import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { mm, pt } from './types'

export const PAPER = { a4: { name: 'A4', w: 210, h: 297 }, letter: { name: 'Letter', w: 215.9, h: 279.4 } }
/** Page 1 of a saved box, split over home-printer pages at full size. Neighbours share a strip, so they can be taped together. */
export async function tile(page1: Uint8Array, paper: keyof typeof PAPER): Promise<Uint8Array> {
  const margin = 12, lap = 10, out = await PDFDocument.create(), [art] = await out.embedPdf(page1, [0]), font = await out.embedFont(StandardFonts.Helvetica), edge = 14, W = mm(art.width) - 2 * edge, H = mm(art.height) - edge // the page's own white margins need no paper
  const count = (size: number, room: number) => Math.max(1, Math.ceil((size - lap) / (room - lap) - 1e-6)), { w, h, name } = PAPER[paper]
  const [pw, ph] = [[w, h], [h, w]].sort((a, b) => count(W, a[0] - 2 * margin) * count(H, a[1] - 2 * margin) - count(W, b[0] - 2 * margin) * count(H, b[1] - 2 * margin))[0]
  const rw = pw - 2 * margin, rh = ph - 2 * margin, cols = count(W, rw), rows = count(H, rh), grey = rgb(0.45, 0.45, 0.45), white = rgb(1, 1, 1)
  // The drawing sits in the middle of the pages together
  const x0 = (cols * (rw - lap) + lap - W) / 2, y0 = (rows * (rh - lap) + lap - H) / 2
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const p = out.addPage([pt(pw), pt(ph)]), up = rows - 1 - r, dx = margin + x0 - c * (rw - lap), dy = margin + y0 - up * (rh - lap)
    const box = (x: number, y: number, bw: number, bh: number, color = grey) => p.drawRectangle({ x: pt(x), y: pt(y), width: pt(bw), height: pt(bh), color })
    p.drawPage(art, { x: pt(dx - edge), y: pt(dy) })
    for (const [x, y, bw, bh] of [[0, 0, pw, margin], [0, ph - margin, pw, margin], [0, 0, margin, ph], [pw - margin, 0, margin, ph]]) box(x, y, bw, bh, white)
    // A corner mark where the shared strips cross; the same marks fall on top of each other on the next page
    const xs = [...(c ? [margin + lap / 2] : []), ...(c < cols - 1 ? [pw - margin - lap / 2] : [])], ys = [...(up ? [margin + lap / 2] : []), ...(up < rows - 1 ? [ph - margin - lap / 2] : [])]
    for (const x of xs) { box(x - 0.05, margin - 5, 0.1, 5); box(x - 0.05, ph - margin, 0.1, 5) }
    for (const y of ys) { box(margin - 5, y - 0.05, 5, 0.1); box(pw - margin, y - 0.05, 5, 0.1) }
    p.drawText(`Page ${r * cols + c + 1} of ${rows * cols}, row ${r + 1}, column ${c + 1}. Print at 100% (actual size) on ${name}, not "fit to page".${rows * cols > 1 ? ' Cut along the short marks, or lay them over each other, and tape.' : ''}`, { x: pt(margin), y: pt(4), size: 7.5, font, color: grey })
  }
  return out.save()
}

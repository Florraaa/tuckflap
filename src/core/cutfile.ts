import type { Raw } from './interpret'
import { blockLabel, boardLabel, foldLabel, markLabel } from './interpret'
import type { Layers } from './layers'
import { layOut, pieceFolds } from './production'
import { buildSheet, chains, trimCuts } from './sheet'
import { STYLE, bounds, dist, flatten, isFold, lerp, segPoints, type Doc, type Pt, type Seg } from './types'

/**
 * Cutting files. The board and the extra pieces are separate: outlines of glued-on pieces appear on the board only on
 * the PLACEMENT layer, which is a position mark and must not be cut. The pieces themselves are laid out underneath.
 */
interface CutLayer { name: string; color: string; aci: number; segs: Seg[] }
function cutLayers(doc: Doc, layers: Layers): { list: CutLayer[]; notes: { text: string; at: Pt; size: number }[] } {
  const sheet = buildSheet(doc), lines = trimCuts(doc.segs, sheet), loose = pieceFolds(sheet, layers), by = (f: (s: Seg) => boolean) => lines.filter(f), b = bounds(doc.segs.flatMap(s => [s.p, s.q])), extra = layOut(doc, layers.patches, Math.max(b.w, 200)), drop = b.y0 - 25
  const put = (s: Seg): Seg => { const f = (p: Pt): Pt => [p[0] + b.x0, p[1] + drop]; return { ...s, kind: 'cut', p: f(s.p), q: f(s.q), ...(s.c && { c: s.c.map(f) as [Pt, Pt] }) } }
  const fold = (kind: Seg['kind'], method?: Seg['method']) => by(s => s.kind === kind && s.method === method && !loose.has(s.id))
  const list: CutLayer[] = [
    { name: 'CUT', color: STYLE.cut.color, aci: 7, segs: by(s => s.kind === 'cut') },
    { name: 'CREASE_VALLEY', color: STYLE.valley.color, aci: 5, segs: fold('valley') }, { name: 'CREASE_MOUNTAIN', color: STYLE.mountain.color, aci: 1, segs: fold('mountain') },
    { name: 'HALFCUT_VALLEY', color: '#0090ff', aci: 4, segs: fold('valley', 'halfcut') }, { name: 'HALFCUT_MOUNTAIN', color: '#ff6060', aci: 11, segs: fold('mountain', 'halfcut') },
    { name: 'VGROOVE_VALLEY', color: '#4040a0', aci: 174, segs: fold('valley', 'vgroove') }, { name: 'VGROOVE_MOUNTAIN', color: '#a04040', aci: 14, segs: fold('mountain', 'vgroove') },
    { name: 'PERF', color: STYLE.perf.color, aci: 3, segs: by(s => s.kind === 'perf') },
    { name: 'PEEL', color: STYLE.peel.color, aci: 6, segs: by(s => s.kind === 'peel') },
    { name: 'PLACEMENT', color: STYLE.add.color, aci: 30, segs: by(s => s.kind === 'add') },
    ...(['valley', 'mountain'] as const).map(k => ({ name: `PLACEMENT_${k.toUpperCase()}`, color: STYLE[k].color, aci: 32, segs: by(s => s.kind === k && loose.has(s.id)) })),
  ]
  for (const e of extra) {
    const name = `EXTRA_${e.patch.material.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`, had = list.find(l => l.name === name), segs = e.segs.map(put)
    if (had) had.segs.push(...segs); else list.push({ name, color: '#806040', aci: 34, segs })
  }
  const notes = [
    ...doc.segs.filter(s => isFold(s.kind) && foldLabel(s)).map(s => ({ text: foldLabel(s), at: lerp(s.p, s.q, 0.5), size: 2.2 })), ...doc.marks.map(m => ({ text: markLabel(m), at: m.at, size: 2.4 })),
    { text: boardLabel(doc), at: [b.cx, b.y0 - 7] as Pt, size: 3 }, { text: blockLabel(doc), at: [b.cx, b.y0 - 12] as Pt, size: 3 },
    ...extra.map(e => ({ text: `${e.patch.material.name} ${+e.patch.t.toFixed(2)} mm`, at: [e.at[0] + b.x0 + e.w / 2, e.at[1] + drop - 5] as Pt, size: 2.2 })),
  ]
  return { list: list.filter(l => l.segs.length), notes }
}
const path = (chain: Seg[]) => { const p = chain.flatMap((s, i) => flatten(s, 0.02).slice(i ? 1 : 0)), a = p[0], z = p[p.length - 1], closed = p.length > 3 && Math.hypot(a[0] - z[0], a[1] - z[1]) < 0.01; return { p: closed ? p.slice(0, -1) : p, closed } }

/** DXF R12, the version every cutter reads. Millimetres. */
export function writeDxf(doc: Doc, layers: Layers): string {
  const { list, notes } = cutLayers(doc, layers), out: (string | number)[] = [], n = (v: number) => v.toFixed(4)
  const put = (...v: (string | number)[]) => out.push(...v)
  put(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB', 0, 'TABLE', 2, 'LAYER', 70, list.length + 1)
  for (const l of [...list, { name: 'NOTES', aci: 8 }]) put(0, 'LAYER', 2, l.name, 70, 0, 62, l.aci, 6, 'CONTINUOUS')
  put(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES')
  for (const l of list) for (const c of l.name === 'CUT' || l.name.startsWith('EXTRA') || l.name === 'PLACEMENT' || l.name === 'PEEL' ? chains(l.segs) : l.segs.map(s => [s])) {
    if (c.length === 1 && c[0].c && isFold(c[0].kind)) { // arcs, so that a curved crease does not come back as many straight ones
      const s = c[0], q = flatten(s, 0.3), m = q.length - 1, way = (t: number) => { const u = 1 - t, [a, b, d, e] = segPoints(s), g = (k: number) => u * u * (b[k] - a[k]) + 2 * u * t * (d[k] - b[k]) + t * t * (e[k] - d[k]); return Math.atan2(g(1), g(0)) }
      put(0, 'POLYLINE', 8, l.name, 66, 1, 10, '0.0', 20, '0.0', 30, '0.0', 70, 0)
      q.forEach((v, i) => { const turn = i < m ? way(Math.min(0.9999, (i + 1) / m)) - way(Math.max(0.0001, i / m)) : 0; const bulge = Math.tan(Math.atan2(Math.sin(turn), Math.cos(turn)) / 4), least = i < m ? 0.04 / dist(v, q[i + 1]) : 0; put(0, 'VERTEX', 8, l.name, 10, n(v[0]), 20, n(v[1]), 30, '0.0', 42, (Math.abs(bulge) < least ? (bulge < 0 ? -least : least) : bulge).toFixed(6)) }) // never quite straight, or that stretch would come back as a working fold
      put(0, 'SEQEND', 8, l.name); continue
    }
    const { p, closed } = path(c)
    if (p.length === 2) { put(0, 'LINE', 8, l.name, 10, n(p[0][0]), 20, n(p[0][1]), 30, '0.0', 11, n(p[1][0]), 21, n(p[1][1]), 31, '0.0'); continue }
    put(0, 'POLYLINE', 8, l.name, 66, 1, 10, '0.0', 20, '0.0', 30, '0.0', 70, closed ? 1 : 0)
    for (const q of p) put(0, 'VERTEX', 8, l.name, 10, n(q[0]), 20, n(q[1]), 30, '0.0')
    put(0, 'SEQEND', 8, l.name)
  }
  for (const t of notes) put(0, 'TEXT', 8, 'NOTES', 10, n(t.at[0]), 20, n(t.at[1]), 30, '0.0', 40, n(t.size), 1, t.text.replace(/°/g, '%%d'), 72, 1, 11, n(t.at[0]), 21, n(t.at[1]), 31, '0.0', 73, 2)
  put(0, 'ENDSEC', 0, 'EOF')
  return out.join('\r\n') + '\r\n'
}

export function writeSvg(doc: Doc, layers: Layers): string {
  const { list, notes } = cutLayers(doc, layers), b = bounds([...list.flatMap(l => l.segs.flatMap(s => [s.p, s.q])), ...notes.map(t => t.at)]), m = 10, n = (v: number) => +v.toFixed(4), at = (p: Pt) => `${n(p[0] - b.x0 + m)} ${n(b.y1 - p[1] + m)}`, esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const d = (c: Seg[]) => `M${at(c[0].p)}${c.map(s => (s.c ? `C${at(s.c[0])} ${at(s.c[1])} ${at(s.q)}` : `L${at(s.q)}`)).join('')}${c.length > 2 && Math.hypot(c[0].p[0] - c[c.length - 1].q[0], c[0].p[1] - c[c.length - 1].q[1]) < 0.01 ? 'Z' : ''}`
  const dash = (name: string) => (Object.entries({ CREASE_VALLEY: 'valley', CREASE_MOUNTAIN: 'mountain', HALFCUT_VALLEY: 'valley', HALFCUT_MOUNTAIN: 'mountain', VGROOVE_VALLEY: 'valley', VGROOVE_MOUNTAIN: 'mountain', PLACEMENT_VALLEY: 'valley', PLACEMENT_MOUNTAIN: 'mountain', PERF: 'perf', PEEL: 'peel', PLACEMENT: 'add' }) as [string, Seg['kind']][]).find(([k]) => k === name)?.[1]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(b.w + 2 * m)}mm" height="${n(b.h + 2 * m)}mm" viewBox="0 0 ${n(b.w + 2 * m)} ${n(b.h + 2 * m)}">\n${list.map(l => { const k = dash(l.name); return `<g id="${l.name}" fill="none" stroke="${l.color}" stroke-width="0.25"${k ? ` stroke-dasharray="${STYLE[k].dash.join(' ')}"` : ''}>${(k && l.name !== 'PEEL' && l.name !== 'PLACEMENT' ? l.segs.map(s => [s]) : chains(l.segs)).map(c => `<path d="${d(c)}"/>`).join('')}</g>` }).join('\n')}\n<g id="NOTES" font-family="Helvetica, Arial, sans-serif" text-anchor="middle" fill="#444">${notes.map(t => `<text x="${n(t.at[0] - b.x0 + m)}" y="${n(b.y1 - t.at[1] + m + t.size * 0.35)}" font-size="${t.size}">${esc(t.text)}</text>`).join('')}</g>\n</svg>\n`
}

// ---- Reading DXF ----

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
/** AutoCAD colour index to RGB; 7 is "black or white", drawn black here. */
function aci(i: number): string {
  if (i < 10) return ['#000000', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#000000', '#808080', '#c0c0c0'][i] ?? '#000000'
  if (i > 249) { const v = 51 + (i - 250) * 40; return hex(v, v, v) }
  const h = (Math.floor(i / 10) - 1) * 15, v = [1, 0.65, 0.5, 0.3, 0.15][Math.floor((i % 10) / 2)] * 255, lo = i % 2 ? v / 2 : 0, k = (n: number) => { const x = (n + h / 60) % 6; return v - (v - lo) * Math.max(0, Math.min(1, Math.min(x, 4 - x))) }
  return hex(k(5), k(3), k(1))
}
const quarter = (c: Pt, r: number, a: number, b: number): Pt[] => { const h = (4 / 3) * Math.tan((b - a) / 4) * r, p = (t: number): Pt => [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)], [s, e] = [p(a), p(b)]; return [s, [s[0] - h * Math.sin(a), s[1] + h * Math.cos(a)], [e[0] + h * Math.sin(b), e[1] - h * Math.cos(b)], e] }
const arc = (c: Pt, r: number, a: number, b: number): Pt[][] => { const n = Math.max(1, Math.ceil(Math.abs(b - a) / (Math.PI / 2) - 1e-9)); return Array.from({ length: n }, (_, i) => quarter(c, r, a + ((b - a) * i) / n, a + ((b - a) * (i + 1)) / n)) }
/** Polyline side with DXF bulge (tangent of a quarter of the arc angle). */
const side = (p: Pt, q: Pt, bulge: number): Pt[][] => {
  if (!bulge) return [[p, q]]
  const th = 4 * Math.atan(bulge), l = Math.hypot(q[0] - p[0], q[1] - p[1]), r = l / 2 / Math.sin(th / 2), a = Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2 - th / 2, c: Pt = [p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)], s = Math.atan2(p[1] - c[1], p[0] - c[0])
  return arc(c, Math.abs(r), s, s + th)
}
type Ent = { type: string; g: [number, string][] }
export function readDxf(source: string): Raw {
  if (source.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF first.')
  const lines = source.split(/\r\n|\r|\n/), ents: Ent[] = []
  let units = 0, scale = 1, header = ''
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i]), v = lines[i + 1].trim()
    if (Number.isNaN(code)) throw new Error('This file is not a readable DXF.')
    if (code === 0) ents.push({ type: v, g: [] }); else ents.at(-1)?.g.push([code, v])
    if (code === 0) header = ''; else if (code === 9) header = v; else if (header === '$INSUNITS' && code === 70) units = +v; else if (header === '$LTSCALE' && code === 40) scale = +v
  }
  const k = ({ 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 } as Record<number, number>)[units] ?? 1
  const str = (e: Ent, c: number) => e.g.find(([x]) => x === c)?.[1], num = (e: Ent, c: number, d = 0) => { const v = parseFloat(str(e, c) ?? ''); return Number.isFinite(v) ? v : d }, all = (e: Ent, c: number) => e.g.filter(([x]) => x === c).map(([, v]) => parseFloat(v))
  const layers = new Map<string, { color: number; line: string; off: boolean }>(), dashes = new Map<string, number[]>(), blocks = new Map<string, Ent[]>(), body: Ent[] = []
  let section = '', block: Ent[] | null = null
  for (const e of ents) {
    if (e.type === 'SECTION') section = str(e, 2) ?? ''
    else if (e.type === 'LAYER') layers.set(str(e, 2) ?? '', { color: Math.abs(num(e, 62, 7)), line: str(e, 6) ?? '', off: num(e, 62, 7) < 0 || (num(e, 70) & 1) === 1 })
    else if (e.type === 'LTYPE') dashes.set((str(e, 2) ?? '').toUpperCase(), all(e, 49).map(v => Math.abs(v) * scale * k))
    else if (section === 'BLOCKS') { if (e.type === 'BLOCK') blocks.set(str(e, 2) ?? '', (block = [e])); else if (e.type === 'ENDBLK') block = null; else block?.push(e) }
    else if (section === 'ENTITIES') body.push(e)
  }
  const raw: Raw = { strokes: [], texts: [], ...(!([1, 2, 4, 5, 6].includes(units)) && { guess: k }) }
  const walk = (list: Ent[], place: (p: Pt) => Pt, depth: number, inherit?: { layer: string; color: number }) => {
    for (let i = 0; i < list.length; i++) {
      const e = list[i], own = str(e, 8) ?? '0', layer = own === '0' && inherit ? inherit.layer : own, info = layers.get(layer), at = (x: number, y: number, n = 0): Pt => [all(e, x)[n] ?? 0, all(e, y)[n] ?? 0]
      if (info?.off || num(e, 60) === 1 || num(e, 67) === 1) continue // hidden, or on a print layout
      // Seen from behind (extrusion 0,0,-1), these entities store x mirrored
      const back = num(e, 230, 1) < 0, spot = back && /^(ARC|CIRCLE|LWPOLYLINE|POLYLINE|TEXT|INSERT)$/.test(e.type) ? (p: Pt) => place([-p[0], p[1]]) : place
      const c62 = num(e, 62, 256), color = c62 === 256 ? info?.color ?? 7 : c62 === 0 ? inherit?.color ?? 7 : Math.abs(c62), rgb = str(e, 420), line = (str(e, 6) ?? 'BYLAYER').toUpperCase()
      const draw = (pieces: Pt[][]) => pieces.length && raw.strokes.push({ color: rgb ? '#' + (+rgb).toString(16).padStart(6, '0') : aci(color), dash: dashes.get(line === 'BYLAYER' ? (info?.line ?? '').toUpperCase() : line) ?? [], layer, pieces: pieces.map(p => p.map(q => { const [x, y] = spot(q); return [x * k, y * k] as Pt })) })
      const poly = (v: { p: Pt; b: number }[], closed: boolean) => draw(v.flatMap((a, n) => { const b = v[n + 1] ?? (closed ? v[0] : undefined); return b ? side(a.p, b.p, a.b) : [] }))
      if (e.type === 'LINE') draw([[at(10, 20), at(11, 21)]])
      else if (e.type === 'CIRCLE') draw(arc(at(10, 20), num(e, 40), 0, 2 * Math.PI))
      else if (e.type === 'ARC') { const a = (num(e, 50) * Math.PI) / 180; let b = (num(e, 51) * Math.PI) / 180; if (b <= a) b += 2 * Math.PI; draw(arc(at(10, 20), num(e, 40), a, b)) }
      else if (e.type === 'ELLIPSE') { const c = at(10, 20), m = at(11, 21), r = num(e, 40, 1) * (back ? -1 : 1), a = num(e, 41); let b = num(e, 42, 2 * Math.PI); if (b <= a) b += 2 * Math.PI; draw(arc([0, 0], 1, a, b).map(s => s.map(([x, y]): Pt => [c[0] + m[0] * x - m[1] * r * y, c[1] + m[1] * x + m[0] * r * y]))) }
      else if (e.type === 'LWPOLYLINE') { const v: { p: Pt; b: number }[] = []; for (const [c, t] of e.g) { if (c === 10) v.push({ p: [+t, 0], b: 0 }); else if (v.length && c === 20) v.at(-1)!.p[1] = +t; else if (v.length && c === 42) v.at(-1)!.b = +t } poly(v, (num(e, 70) & 1) === 1) }
      else if (e.type === 'POLYLINE') { const v: { p: Pt; b: number }[] = []; while (list[i + 1]?.type === 'VERTEX') { const x = list[++i]; if (!(num(x, 70) & 16)) v.push({ p: [num(x, 10), num(x, 20)], b: num(x, 42) }) } poly(v, (num(e, 70) & 1) === 1) }
      else if (e.type === 'SPLINE') { // de Boor, sampled finely enough for cutting
        const deg = num(e, 71, 3), knots = all(e, 40), xs = all(e, 10), ys = all(e, 20), ws = all(e, 41), ctrl = xs.map((x, n) => { const w = ws[n] ?? 1; return [x * w, ys[n] * w, w] })
        if (knots.length < ctrl.length + deg + 1) continue
        const t0 = knots[deg], t1 = knots[ctrl.length], n = Math.max(8, (ctrl.length - deg) * 12), pts = Array.from({ length: n + 1 }, (_, s): Pt => {
          const t = t0 + ((t1 - t0) * s) / n; let j = deg; while (j < ctrl.length - 1 && t >= knots[j + 1]) j++
          const d = Array.from({ length: deg + 1 }, (_, q) => [...ctrl[j - deg + q]])
          for (let r = 1; r <= deg; r++) for (let q = deg; q >= r; q--) { const lo = knots[j - deg + q], a = (t - lo) / (knots[j + 1 + q - r] - lo || 1); d[q] = d[q].map((v, x) => (1 - a) * d[q - 1][x] + a * v) }
          return [d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]
        })
        draw(pts.slice(1).map((p, s) => [pts[s], p]))
      } else if (e.type === 'TEXT' || e.type === 'MTEXT') {
        const text = (e.g.filter(([c]) => c === 3 || c === 1).map(([, v]) => v).join('')).replace(/%%d/gi, '°').replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[ACFHQTWfp][^;]*;|[{}]|\\[LlOoKk]/g, '').replace(/\\P/g, ' ').trim()
        const h = num(e, 40, 2.5), w = text.length * h * 0.6, a = (num(e, 50) * Math.PI) / 180, m = e.type === 'MTEXT' ? num(e, 71, 1) : 0, centred = e.type === 'TEXT' && (num(e, 72) || num(e, 73)), hx = e.type === 'MTEXT' ? [w / 2, 0, -w / 2][(m - 1) % 3] : centred ? [w / 2, 0, -w / 2][num(e, 72)] ?? 0 : w / 2, hy = e.type === 'MTEXT' ? [-h / 2, 0, h / 2][Math.floor((m - 1) / 3)] : centred && num(e, 73) === 2 ? 0 : h / 2, o = centred ? at(11, 21) : at(10, 20)
        const [x, y] = spot([o[0] + hx * Math.cos(a) - hy * Math.sin(a), o[1] + hx * Math.sin(a) + hy * Math.cos(a)]); raw.texts.push({ text, at: [x * k, y * k] })
      } else if (e.type === 'INSERT' && depth < 8) {
        const b = blocks.get(str(e, 2) ?? ''), o = at(10, 20), sx = num(e, 41, 1), sy = num(e, 42, 1), a = (num(e, 50) * Math.PI) / 180, from: Pt = b ? [num(b[0], 10), num(b[0], 20)] : [0, 0]
        if (b) walk(b.slice(1), p => { const x = (p[0] - from[0]) * sx, y = (p[1] - from[1]) * sy; return spot([o[0] + x * Math.cos(a) - y * Math.sin(a), o[1] + x * Math.sin(a) + y * Math.cos(a)]) }, depth + 1, { layer, color })
      }
    }
  }
  walk(body, p => p, 0)
  return raw
}

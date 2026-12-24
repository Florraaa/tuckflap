import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { between } from '../core/fold'
import { foldLabel, markLabel } from '../core/interpret'
import { ITEMS, shape as shapeOf } from '../core/extras'
import { material } from '../core/materials'
import { crossing, faceAt, inLoop, project } from '../core/sheet'
import { STYLE, bounds, dist, foldAngle, isFold, lerp, newId, segPoints, type Doc, type Mark, type Pt, type Seg } from '../core/types'
import { baseCentre, commit, get, moveBy, moved as shifted, place as putDown, preview, remove, run, selectPatch, set, setKind, stretched, toggleMark, typing, use } from './store'

interface View { k: number; x: number; y: number } // screen = (x + k·X, y − k·Y)
const pathOf = (s: Seg) => (s.c ? `M${s.p}C${s.c[0]} ${s.c[1]} ${s.q}` : `M${s.p}L${s.q}`)

/** Snap to line ends, middles and crossings, then to the grid. */
function snap(p: Pt, segs: Seg[], reach: number, skip?: Set<number>): { p: Pt; on: string | null } {
  let best: Pt | null = null, d = reach, on: string | null = null
  const near = segs.filter(s => !skip?.has(s.id) && project(p, s.p, s.q)[1] < reach * 4)
  const test = (q: Pt, name: string, bias = 1) => { const e = dist(p, q) * bias; if (e < d) { d = e; best = q; on = name } }
  for (const s of near) { test(s.p, 'end'); test(s.q, 'end'); if (!s.c) test(lerp(s.p, s.q, 0.5), 'middle', 1.3) }
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) if (!near[i].c && !near[j].c) { const x = crossing(near[i].p, near[i].q, near[j].p, near[j].q); if (x) test(lerp(near[i].p, near[i].q, x[0]), 'crossing', 1.1) }
  if (!best) for (const s of near) if (!s.c) { const [t, e] = project(p, s.p, s.q); if (e < d * 0.6) { d = e; best = lerp(s.p, s.q, t); on = 'line' } }
  return { p: best ?? [Math.round(p[0]), Math.round(p[1])], on }
}
const ortho = (from: Pt, p: Pt): Pt => { const a = Math.round(Math.atan2(p[1] - from[1], p[0] - from[0]) / (Math.PI / 4)) * (Math.PI / 4), l = (p[0] - from[0]) * Math.cos(a) + (p[1] - from[1]) * Math.sin(a); return [from[0] + l * Math.cos(a), from[1] + l * Math.sin(a)] }
const round3 = (v: number) => Math.round(v * 1000) / 1000

function shape(tool: string, a: Pt, b: Pt, kind: Seg['kind'], sides = 0): Seg[] {
  const line = (p: Pt, q: Pt, c?: [Pt, Pt]): Seg => ({ id: newId(), kind, p, q, ...(c && { c }) })
  if (tool === 'line') return dist(a, b) > 0.01 ? [line(a, b)] : []
  if (tool === 'rect') { const c: Pt[] = [a, [b[0], a[1]], b, [a[0], b[1]]]; return Math.abs(a[0] - b[0]) > 0.01 && Math.abs(a[1] - b[1]) > 0.01 ? c.map((p, i) => line(p, c[(i + 1) % 4])) : [] }
  const r = dist(a, b), h = r * 0.5522847
  if (sides > 2) { const from = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Array.from({ length: sides }, (_, i): Pt => { const t = from + (i * 2 * Math.PI) / sides; return [round3(a[0] + r * Math.cos(t)), round3(a[1] + r * Math.sin(t))] }); return r > 0.01 ? c.map((p, i) => line(p, c[(i + 1) % sides])) : [] }
  const at = (x: number, y: number): Pt => [a[0] + x, a[1] + y]
  return r > 0.01 ? [line(at(r, 0), at(0, r), [at(r, h), at(h, r)]), line(at(0, r), at(-r, 0), [at(-h, r), at(-r, h)]), line(at(-r, 0), at(0, -r), [at(-r, -h), at(-h, -r)]), line(at(0, -r), at(r, 0), [at(h, -r), at(r, -h)])] : []
}

type Drag = { mode: 'pan' | 'move' | 'marquee' | 'end' | 'draw' | 'stretch'; from: Pt; screen: Pt; view: View; doc: Doc; /** Before a copy was left behind, for Undo */ before?: Doc; /** Shift was held on this selected line: it leaves the selection if nothing moves */ drop?: number; id?: number; end?: 'p' | 'q'; moved: boolean; add: boolean; by: Pt }

export function Sheet2D() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), sel = use(s => s.sel), nodes = use(s => s.nodes), tool = use(s => s.tool), kind = use(s => s.kind)
  const face = use(s => s.face), hover = use(s => s.hover), fit = use(s => s.fit), report = use(s => s.report), block = use(s => s.showBlock), plan = use(s => s.plan), layers = plan.layers, placing = use(s => s.placing), old = use(s => s.ghost), zoom = use(s => s.zoom), raw = use(s => s.raw), styles = use(s => s.styles), sides = use(s => s.sides)
  const host = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null), space = useRef(false)
  const [view, setView] = useState<View>({ k: 2, x: 200, y: 400 }), [size, setSize] = useState<Pt>([800, 600])
  const [cursor, setCursor] = useState<{ p: Pt; on: string | null } | null>(null), [start, setStart] = useState<Pt | null>(null), [marquee, setMarquee] = useState<[Pt, Pt] | null>(null), [typed, setTyped] = useState('')
  const [measured, setMeasured] = useState<[Pt, Pt] | null>(null), [guide, setGuide] = useState<[number, number, number, number] | null>(null)
  const live = useRef({ view, cursor, start, typed }); live.current = { view, cursor, start, typed }

  useEffect(() => { const ro = new ResizeObserver(() => host.current && setSize([host.current.clientWidth, host.current.clientHeight])); ro.observe(host.current!); return () => ro.disconnect() }, [])
  const fitted = useRef(''), snug = useRef(true), pressed = useRef({ id: 0, at: 0 }) // snug: the last change of view was a fit, so a new window size fits again
  useEffect(() => { // fit on request, and again if the pane had no size yet
    const key = `${fit}:${size}`, asked = !fitted.current.startsWith(`${fit}:`)
    if (fitted.current === key || !host.current?.clientWidth || (!asked && !snug.current && fitted.current)) return
    fitted.current = key; snug.current = true
    const { clientWidth: w, clientHeight: h } = host.current, b = doc.segs.length ? bounds(doc.segs.flatMap(segPoints)) : bounds([[0, 0], [200, 150]])
    const k = Math.min((w - 90) / Math.max(b.w, 1), (h - 90) / Math.max(b.h, 1), 20)
    setView({ k, x: w / 2 - b.cx * k, y: h / 2 + b.cy * k })
  }, [fit, size, doc])

  useEffect(() => {
    const el = host.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault(); snug.current = false
      const r = el.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
      setView(v => { if (!e.ctrlKey && !e.metaKey) return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }; const k = Math.min(80, Math.max(0.1, v.k * Math.exp(-e.deltaY * 0.01))), f = k / v.k; return { k, x: mx - (mx - v.x) * f, y: my - (my - v.y) * f } })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  useEffect(() => { if (!zoom.n) return; snug.current = false; setView(v => { const k = Math.min(80, Math.max(0.1, v.k * zoom.by)), f = k / v.k, mx = size[0] / 2, my = size[1] / 2; return { k, x: mx - (mx - v.x) * f, y: my - (my - v.y) * f } }) }, [zoom])

  const place = (b: Pt) => {
    const { start } = live.current, { tool, kind, doc, sides } = get()
    if (!start) return
    const made = shape(tool, start, b, kind, sides), first = kind === 'cut' && tool !== 'line' && (tool === 'rect' || sides > 2) && !doc.segs.length
    if (made.length) commit({ ...doc, segs: [...doc.segs, ...made] }, { sel: new Set(first ? made.map(s => s.id) : []), ...(first && { tool: 'select' }) }) // the bottom of a box is ready for its walls
    // Lines chain until Escape, or until the outline closes
    setStart(tool === 'line' && made.length && !doc.segs.some(s => dist(s.p, b) < 0.01 || dist(s.q, b) < 0.01) ? b : null); setTyped('')
  }

  useEffect(() => {
    let tabbed = false // the focused control was reached with Tab, not clicked
    const point = () => { tabbed = false }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Tab') tabbed = true
      if (typing() || get().dialog || get().onMaterial) return
      const { start, cursor, typed } = live.current, s = get(), k = e.key, on = document.activeElement
      if (e.type === 'keyup' && k === ' ') space.current = false
      // Lists keep every key, sliders their arrows, and a control reached with Tab the key that presses it. After a click, Space still pans
      if (on instanceof HTMLSelectElement || (k.startsWith('Arrow') && on?.matches('[type=range]')) || (k === ' ' && tabbed && on?.matches('button, summary, input'))) return
      if (k === ' ') { space.current = e.type === 'keydown'; e.preventDefault(); return }
      if (e.type === 'keyup' || e.metaKey || e.ctrlKey) return
      if (start && cursor && /^[\d.,x]$/.test(k)) { setTyped(typed + k); return e.preventDefault() }
      if (start && k === 'Backspace') return setTyped(typed.slice(0, -1))
      if (start && k === 'Enter' && cursor && typed) {
        // A comma is a decimal point, except between the two sides of a rectangle
        const [a, b] = (s.tool === 'rect' ? typed.split(typed.includes('x') ? 'x' : ',') : [typed]).map(v => parseFloat(v.replace(',', '.'))), near = ortho(start, cursor.p)
        // The cursor sits on whole millimetres, so a line off by no more than that is meant to run straight or at 45°, unless it points at something
        const aim = s.tool === 'line' && !cursor.on && dist(near, cursor.p) < Math.min(0.75, dist(start, cursor.p) * 0.1) ? near : cursor.p, dx = aim[0] - start[0], dy = aim[1] - start[1], l = Math.hypot(dx, dy) || 1
        if (!(a > 0)) return
        return place(s.tool === 'rect' ? [start[0] + a * (dx < 0 ? -1 : 1), start[1] + (b || a) * (dy < 0 ? -1 : 1)] : [round3(start[0] + (dx / l) * a), round3(start[1] + (dy / l) * a)])
      }
      if (k === 'Escape') { if (start) { setStart(null); setTyped('') } else set({ sel: new Set(), nodes: [], face: -1, tool: 'select' }); setMeasured(null); return }
      if (k === 'Backspace' || k === 'Delete') { return remove() }
      if (k.startsWith('Arrow')) { const d = e.shiftKey ? 10 : e.altKey ? 0.1 : 1; e.preventDefault(); return moveBy(k === 'ArrowLeft' ? -d : k === 'ArrowRight' ? d : 0, k === 'ArrowDown' ? -d : k === 'ArrowUp' ? d : 0) }
      const t = ({ v: 'select', s: 'stretch', l: 'line', r: 'rect', c: 'circle', b: 'base', g: 'glue', m: 'measure', a: 'place' } as const)[k.toLowerCase()]
      if (t) { setStart(null); setTyped(''); return set({ tool: t, nodes: [] }) }
      if (k.toLowerCase() === 'x' && s.tool === 'place') return set({ placing: { ...s.placing, turned: !s.placing.turned } })
      const n = (['cut', 'valley', 'mountain', 'perf', 'add', 'peel'] as const)[+k - 1]
      if (n) setKind(n)
    }
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('pointerdown', point, true)
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('pointerdown', point, true) }
  }, [])
  useEffect(() => { setStart(null); setTyped(''); if (tool !== 'measure') setMeasured(null) }, [tool])

  const X = (p: Pt) => view.x + p[0] * view.k, Y = (p: Pt) => view.y - p[1] * view.k
  const screen = (e: PointerEvent): Pt => { const r = host.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const world = (s: Pt): Pt => [(s[0] - view.x) / view.k, (view.y - s[1]) / view.k]
  const reach = 8 / view.k, drawingTool = tool === 'line' || tool === 'rect' || tool === 'circle' || tool === 'measure'
  /** Where a palette item lands: whole millimetres, pulled to the middle of the panel it is over. */
  const spot = (w: Pt): Pt => {
    const f = faceAt(sheet, w), b = f && bounds(f.loop.map(i => sheet.pts[i])), near = (v: number, mid?: number) => (mid !== undefined && Math.abs(v - mid) < reach ? mid : Math.round(v))
    return ITEMS.find(i => i.id === placing.id)?.edge ? w : [near(w[0], b?.cx), near(w[1], b?.cy)]
  }
  const pointer = (e: PointerEvent, skip?: Set<number>, from = start) => { const raw = world(screen(e)), s = snap(raw, doc.segs, reach, skip); return e.shiftKey && from ? { p: s.on === 'end' && dist(ortho(from, s.p), s.p) < 0.01 ? s.p : (ortho(from, raw).map(round3) as Pt), on: null } : s }

  const down = (e: PointerEvent) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    const { doc, sel, sheet, nodes, plan: { layers } } = get() // leaving a number box may just have changed them
    const s = screen(e), w = world(s), base = { from: w, screen: s, view, doc, moved: false, add: e.shiftKey, by: [0, 0] as Pt }
    host.current!.setPointerCapture(e.pointerId)
    if (e.button === 1 || space.current) { snug.current = false; drag.current = { ...base, mode: 'pan' }; return }
    if (e.button !== 0) return
    if (tool === 'measure') { const p = pointer(e).p; if (start) { setMeasured([start, p]); setStart(null) } else { setStart(p); setMeasured(null) } return }
    if (drawingTool) { const p = pointer(e).p; if (start) place(p); else { setStart(p); drag.current = { ...base, from: p, mode: 'draw' } } return }
    if (tool === 'place') return putDown(spot(w), e.shiftKey)
    if (tool === 'base' || tool === 'glue') { const f = faceAt(sheet, w); if (f) toggleMark(tool, f.id, w); return }
    if (tool === 'stretch') { drag.current = { ...base, from: snap(w, doc.segs, reach).p, mode: nodes.length && nodes.some(n => dist([X(n), Y(n)], s) < 12) ? 'stretch' : 'marquee' }; return }
    const t = e.target as Element, id = +(t.closest('[data-id]')?.getAttribute('data-id') ?? 0), end = t.getAttribute('data-end') as 'p' | 'q' | null
    if (end) { drag.current = { ...base, mode: 'end', id: [...sel][0], end }; return }
    if (id) {
      const twice = pressed.current.id === id && e.timeStamp - pressed.current.at < 400; pressed.current = { id: twice ? 0 : id, at: e.timeStamp } // a press carries no click count
      if (twice) return selectChain(id)
      const owner = layers.patches.find(p => p.mark?.id === id)
      if (owner && !e.shiftKey && !sel.has(id)) { selectPatch(owner); drag.current = { ...base, from: snap(w, doc.segs, reach).p, mode: 'move' }; return }
      const next = sel.has(id) ? sel : new Set(e.shiftKey ? [...sel, id] : [id])
      set({ sel: next, face: -1 }); drag.current = { ...base, ...(e.shiftKey && sel.has(id) && { drop: id }), from: snap(w, doc.segs, reach).p, mode: 'move' }
      return
    }
    // The topmost add-on or peeled area under the pointer
    const hit = e.shiftKey ? undefined : [...layers.patches].reverse().find(p => p.faces.length && inLoop(w, p.outer) && !p.holes.some(h => inLoop(w, h)))
    if (hit) { if (!hit.segs.every(i => sel.has(i))) selectPatch(hit); drag.current = { ...base, from: snap(w, doc.segs, reach).p, mode: 'move' } }
    else drag.current = { ...base, mode: 'marquee' }
  }
  const move = (e: PointerEvent) => {
    const s = screen(e), w = world(s), d = drag.current
    if (d && dist(s, d.screen) > 3) d.moved = true
    if (!d) { const c = pointer(e); setCursor(drawingTool ? c : tool === 'place' ? { p: spot(w), on: null } : { p: w, on: null }); if (!drawingTool) { const f = faceAt(sheet, w)?.id ?? -1; if (f !== hover) set({ hover: f }) } return }
    if (d.mode === 'pan') return setView({ ...d.view, x: d.view.x + s[0] - d.screen[0], y: d.view.y + s[1] - d.screen[1] })
    if (!d.moved) return
    if (d.mode === 'move' && e.altKey && !d.before) { // Option leaves the original where it was
      const { sel } = get(), fresh = new Map([...sel].map(i => [i, newId()])), copy = <T extends { id: number }>(x: T): T => ({ ...x, id: fresh.get(x.id)! })
      d.before = d.doc; d.doc = { ...d.doc, segs: [...d.doc.segs, ...d.doc.segs.filter(g => sel.has(g.id)).map(copy)], marks: [...d.doc.marks, ...d.doc.marks.filter(m => sel.has(m.id)).map(copy)] }
      set({ sel: new Set(fresh.values()) })
    }
    if (d.mode === 'marquee') return setMarquee([d.from, w])
    if (d.mode === 'draw') return setCursor(pointer(e, undefined, d.from))
    const own = d.mode === 'end' ? new Set([d.id!]) : d.mode === 'move' ? get().sel : new Set<number>()
    let to = snap(w, d.doc.segs, reach, own)
    if (!to.on && d.mode !== 'end') to = { p: [d.from[0] + Math.round(w[0] - d.from[0]), d.from[1] + Math.round(w[1] - d.from[1])], on: null } // whole millimetres from where it was, so a sideways drag stays sideways
    if (e.shiftKey) { const dx = Math.abs(w[0] - d.from[0]), dy = Math.abs(w[1] - d.from[1]); to = { p: dx > dy ? [to.p[0], d.from[1]] : [d.from[0], to.p[1]], on: null } }
    setCursor(to)
    let dx = to.p[0] - d.from[0], dy = to.p[1] - d.from[1]
    if (d.mode === 'move' && !e.shiftKey) { const mid = centring(d.doc, get().sel, dx, dy); if (mid) [dx, dy] = mid; setGuide(mid && [mid[2], mid[3], mid[4], mid[5]]) }
    d.by = [dx, dy]
    // Joined lines come along; Command pulls one off
    const was = d.mode === 'end' && d.doc.segs.find(g => g.id === d.id)![d.end!]
    if (was) preview(e.metaKey ? { ...d.doc, segs: d.doc.segs.map(g => (g.id === d.id ? { ...g, [d.end!]: to.p } : g)) } : stretched(d.doc, [was], to.p[0] - was[0], to.p[1] - was[1]))
    if (d.mode === 'move') preview(shifted(d.doc, get().sel, dx, dy, e.metaKey || !!d.before))
    if (d.mode === 'stretch') preview(stretched(d.doc, nodes, dx, dy))
  }
  const up = (e: PointerEvent) => {
    const d = drag.current; drag.current = null; setGuide(null)
    if (!d) return
    if (d.moved) pressed.current.id = 0 // a drag is not the first half of a double-click
    if (!d.moved && d.drop) set({ sel: new Set([...get().sel].filter(i => i !== d.drop)) })
    const w = world(screen(e))
    // A name or BASE sits where people click the panel: a click means the panel, a drag moves the label
    const chip = !d.moved && d.mode === 'move' && !d.add && get().sel.size === 1 ? doc.marks.find(m => get().sel.has(m.id) && (m.type === 'name' || m.type === 'base')) : undefined, under = chip && faceAt(sheet, chip.at)
    if (under) return set({ sel: new Set(), face: under.id })
    if (d.mode === 'draw') { if (d.moved) place(pointer(e, undefined, d.from).p); return }
    if (d.mode === 'marquee') {
      setMarquee(null)
      const b = bounds([d.from, w]), inside = (p: Pt) => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1
      if (tool === 'stretch') return set({ nodes: d.moved ? doc.segs.flatMap(s => [s.p, s.q]).concat(doc.marks.map(m => m.at)).filter((p, i, a) => inside(p) && a.findIndex(o => dist(o, p) < 0.01) === i) : [] })
      if (!d.moved) return set({ sel: d.add ? sel : new Set(), face: faceAt(sheet, w)?.id ?? -1 })
      // Dragging right takes whole lines, dragging left takes everything touched
      const touch = w[0] < d.from[0], frame: [Pt, Pt][] = [[[b.x0, b.y0], [b.x1, b.y0]], [[b.x1, b.y0], [b.x1, b.y1]], [[b.x1, b.y1], [b.x0, b.y1]], [[b.x0, b.y1], [b.x0, b.y0]]]
      const hits = [...doc.segs.filter(s => (inside(s.p) && inside(s.q)) || (touch && (inside(s.p) || inside(s.q) || frame.some(([p, q]) => crossing(s.p, s.q, p, q))))), ...doc.marks.filter(m => inside(m.at))].map(x => x.id)
      return set({ sel: new Set([...(d.add ? sel : []), ...hits]), face: -1 })
    }
    if (!d.moved || d.mode === 'pan') return
    const done = get().doc
    commit(done, d.mode === 'stretch' ? { nodes: nodes.map(n => [n[0] + d.by[0], n[1] + d.by[1]]) } : {}, d.before ?? d.doc)
  }
  /** The middle of the panel a closed shape is dragged over pulls it in, one direction at a time. */
  const centring = (doc: Doc, ids: Set<number>, dx: number, dy: number): [number, number, number, number, number, number] | null => {
    const own = doc.segs.filter(s => ids.has(s.id)), ends = own.flatMap(s => [s.p, s.q])
    if (own.length < 3 || ends.some(p => ends.filter(q => dist(p, q) < 0.01).length !== 2)) return null
    const b = bounds(own.flatMap(segPoints)), c: Pt = [b.cx + dx, b.cy + dy], over = sheet.faces.map(f => f.part >= 0 && { l: f.loop.map(i => sheet.pts[i]) }).filter(f => !!f).filter(f => inLoop(c, f.l)).map(f => bounds(f.l)).filter(f => f.w > b.w && f.h > b.h).sort((x, y) => x.w * x.h - y.w * y.h)[0]
    if (!over) return null
    const x = Math.abs(over.cx - c[0]) < reach ? over.cx - c[0] : NaN, y = Math.abs(over.cy - c[1]) < reach ? over.cy - c[1] : NaN
    return isNaN(x) && isNaN(y) ? null : [dx + (x || 0), dy + (y || 0), isNaN(x) ? 0 : 1, isNaN(y) ? 0 : 1, over.cx, over.cy]
  }
  const selectChain = (id: number) => {
    const first = doc.segs.find(s => s.id === id)
    if (!first) return
    const got = new Set([id]); let grew = true
    while (grew) { grew = false; for (const s of doc.segs) if (!got.has(s.id) && s.kind === first.kind && doc.segs.some(o => got.has(o.id) && [o.p, o.q].some(p => dist(p, s.p) < 0.05 || dist(p, s.q) < 0.05))) { got.add(s.id); grew = true } }
    set({ sel: got })
  }

  const loops = useMemo(() => sheet.faces.map(f => [f.loop, ...f.holes].map(r => 'M' + r.map(i => sheet.pts[i].join(' ')).join('L') + 'Z').join('')), [sheet])
  const lines = useMemo(() => doc.segs.map(s => ({ s, d: pathOf(s) })), [doc.segs])
  /** Lines of an opened file that nobody has given a meaning yet: faint, so they are not taken for missing */
  const skipped = useMemo(() => { const open = styles.filter(s => s.role === 'ignore' && s.unsure); return !raw ? [] : raw.strokes.filter(s => open.some(o => o.color === s.color && o.layer === s.layer && o.dash.join() === s.dash.join())).map(s => ({ color: s.color, d: s.pieces.map(p => (p.length === 4 ? `M${p[0]}C${p[1]} ${p[2]} ${p[3]}` : `M${p[0]}L${p[1]}`)).join('') })) }, [raw, styles])
  const bad = useMemo(() => new Set(report.clashes.flatMap(c => (c.depth > c.t * 1.1 ? [c.a, c.b] : [])).concat(block ? report.blockHits : []).filter(i => i.patch < 0).map(i => i.face)), [report, block])
  const covers = useMemo(() => layers.patches.map(p => [p.outer, ...p.holes].map(r => 'M' + r.map(q => q.join(' ')).join('L') + 'Z').join('')), [layers])
  const hint = tool === 'place' && cursor ? shapeOf(doc, sheet, placing, cursor.p) : null
  const step = view.k > 6 ? 1 : view.k > 0.8 ? 10 : 100, only = sel.size === 1 ? doc.segs.find(s => sel.has(s.id)) : undefined
  const ghost = start && cursor && tool !== 'measure' ? shape(tool, start, cursor.p, kind, sides) : [], rule = tool === 'measure' ? (start && cursor ? [start, cursor.p] as const : measured) : null
  const px = view.k

  /** The hatching already says glue; the word only shows when the flap has room for it. */
  const roomy = (p: Pt) => { const f = faceAt(sheet, p); if (!f) return true; const b = bounds(f.loop.map(i => sheet.pts[i])); return b.w * px > 60 && b.h * px > 34 }
  const chip = (m: Mark) => ({ base: 'BASE', glue: 'GLUE', tear: 'TEAR', name: m.text ?? '', board: `${m.material ?? 'Board'} ${m.t ?? ''} mm`, peel: m.t ? `Peel ${m.t} mm` : 'Peel', add: `${m.material ?? material(doc.material).name}${m.t ? ` ${m.t} mm` : ''}` })[m.type].trim()
  const fits = (m: Mark, w: number) => { if (m.type === 'name') { const f = faceAt(sheet, m.at), b = f && bounds(f.loop.map(i => sheet.pts[i])); return !b || (b.w * px > w + 4 && b.h * px > 18) } const p = layers.patches.find(p => p.mark === m); if (!p) return true; const b = bounds(p.outer); return b.w * px > w + 4 && b.h * px > 18 }
  // Slide a tag along its fold until it clears the others
  const tags: { s: Seg; l: string; x: number; y: number }[] = []
  for (const s of doc.segs) {
    const l = isFold(s.kind) && foldLabel(s)
    if (!l || dist(s.p, s.q) * px < 22) continue
    const m = [0.5, 0.35, 0.65, 0.2, 0.8].map(t => lerp(s.p, s.q, t)).find(m => tags.every(o => Math.abs(o.x - X(m)) > (o.l.length + l.length) * 3.2 + 9 || Math.abs(o.y - Y(m)) > 16))
    if (m) tags.push({ s, l, x: X(m), y: Y(m) })
  }

  return (
    <div ref={host} className={`sheet2d tool-${tool}`} data-testid="sheet" role="application" aria-label="Flat drawing of the box, seen from the inside" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { if (!drag.current) { setCursor(null); set({ hover: -1 }) } }}>
      <svg width="100%" height="100%">
        <defs>
          <pattern id="grid" width={step * px} height={step * px} patternUnits="userSpaceOnUse" x={view.x} y={view.y}><path d={`M${step * px} 0H0V${step * px}`} className="gridline" /></pattern>
          <pattern id="glue" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" className="glue-bg" /><path d="M0 0V5" className="glue-line" /></pattern>
          <pattern id="peel" width="2.4" height="2.4" patternUnits="userSpaceOnUse"><path d="M0 1.2H2.4" className="peel-line" /></pattern>
          <pattern id="tear" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="4" height="4" className="tear-bg" /><path d="M0 0V4" className="tear-line" /></pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${px} ${-px})`}>
          {sheet.faces.map((f, i) => f.part >= 0 && <path key={i} d={loops[i]} fillRule="evenodd" className={`panel ${i === face ? 'on' : i === hover ? 'over' : bad.has(i) ? 'bad' : ''}`} style={(f.glue || f.tear) && i !== face && i !== hover ? { fill: f.tear ? 'url(#tear)' : 'url(#glue)' } : undefined} />)}
          {layers.patches.map((p, i) => <path key={`p${i}`} d={covers[i]} fillRule="evenodd" className="cover" style={{ fill: p.kind === 'peel' ? 'url(#peel)' : p.material.color, fillOpacity: p.kind === 'peel' ? 1 : Math.min(0.75, (p.material.opacity ?? 1) * 0.75) }} />)}
          {old && <g transform={`translate(${baseCentre(sheet).map((v, k) => v - old.base[k]).join(' ')})`}>{old.segs.map((s, i) => <path key={i} d={pathOf(s)} className="before" />)}</g>}
          {skipped.map((d, i) => <path key={`s${i}`} d={d.d} className="skipped" stroke={d.color} />)}
          {lines.map(({ s, d }) => {
            const st = STYLE[s.kind], on = sel.has(s.id)
            return <g key={s.id} data-id={s.id} className="seg">
              {on && <path d={d} className="halo" />}
              <path d={d} className="ink" stroke={st.color} strokeDasharray={st.dash.map(v => Math.max(v * px * 0.8, v * 1.6)).join(' ')} />
              <path d={d} className="grab" />
            </g>
          })}
          {hint && [...hint.segs, ...hint.cut.flat()].map((s, i) => <path key={`h${i}`} d={pathOf(s)} className="ink ghost" stroke={STYLE[s.kind].color} strokeDasharray={STYLE[s.kind].dash.map(v => v * 2).join(' ')} />)}
          {ghost.map((s, i) => <path key={i} d={pathOf(s)} className="ink ghost" stroke={STYLE[kind].color} strokeDasharray={STYLE[kind].dash.map(v => v * 2).join(' ')} />)}
          {rule && <path d={`M${rule[0]}L${rule[1]}`} className="rule" />}
          {!!guide?.[0] && <path d={`M${guide[2]} -9999V9999`} className="rule guide" />}{!!guide?.[1] && <path d={`M-9999 ${guide[3]}H9999`} className="rule guide" />}
        </g>
        {tags.map(({ s, l, x, y }) => <g key={s.id} transform={`translate(${x} ${y})`} className="tag" data-id={s.id}><title>{`${s.step !== undefined ? `Folds at step ${s.step}. ` : ''}Click to change`}</title><rect x={-l.length * 3.2 - 4} y={-7} width={l.length * 6.4 + 8} height={14} rx={7} /><text dy="3.5">{l}</text></g>)}
        {doc.marks.map(m => {
          const l = chip(m), on = sel.has(m.id), w = l.length * 5.6 + 12
          if (!l || (m.type === 'glue' && !on && !roomy(m.at)) || ((m.type === 'add' || m.type === 'peel' || (m.type === 'name' && !on)) && !fits(m, w))) return null
          return <g key={m.id} data-id={m.id} transform={`translate(${X(m.at)} ${Y(m.at)})`} className={`mark ${m.type} ${on ? 'on' : ''}`}><title>{m.type === 'base' ? 'The panel that stays on the table' : markLabel(m)}</title><rect x={-w / 2} y={-8} width={w} height={16} rx={2} /><text dy="3.5">{l}</text></g>
        })}
        {sheet.loose.map((p, i) => <circle key={i} cx={X(p)} cy={Y(p)} r={6} className="loose" />)}
        {nodes.map((p, i) => <rect key={i} x={X(p) - 4} y={Y(p) - 4} width={8} height={8} className="node on" />)}
        {tool === 'select' && only && (['p', 'q'] as const).map(k => <rect key={k} data-end={k} x={X(only[k]) - 4} y={Y(only[k]) - 4} width={8} height={8} className="node" />)}
        {marquee && (() => { const [a, b] = marquee; return <rect className={`marquee ${b[0] < a[0] ? 'touch' : ''}`} x={Math.min(X(a), X(b))} y={Math.min(Y(a), Y(b))} width={Math.abs(X(a) - X(b))} height={Math.abs(Y(a) - Y(b))} /> })()}
        {cursor?.on && drawingTool && <g transform={`translate(${X(cursor.p)} ${Y(cursor.p)})`} className="snap"><circle r={5} /><text x={9} y={-7}>{cursor.on}</text></g>}
        {start && cursor && <text className="readout" x={X(cursor.p) + 14} y={Y(cursor.p) + 22}>{typed ? `${typed} mm ↵` : tool === 'rect' ? `${Math.abs(cursor.p[0] - start[0]).toFixed(1)} × ${Math.abs(cursor.p[1] - start[1]).toFixed(1)} mm` : `${dist(start, cursor.p).toFixed(1)} mm`}</text>}
        {rule && !start && <text className="readout" x={(X(rule[0]) + X(rule[1])) / 2 + 8} y={(Y(rule[0]) + Y(rule[1])) / 2 - 8}>{dist(rule[0], rule[1]).toFixed(2)} mm</text>}
        {only && !only.c && tool === 'select' && <text className="readout" x={(X(only.p) + X(only.q)) / 2 + 12} y={(Y(only.p) + Y(only.q)) / 2 - 12}>{dist(only.p, only.q).toFixed(2)} mm{isFold(only.kind) ? `, ${foldAngle(only)}°` : ''}</text>}
      </svg>
      {sheet.parts.length > 0 && <div className="inside" title="You are looking at the side that ends up inside. Print and the good side of the board go on the other side.">Inside of the box</div>}
      <div className="corner" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()}><button onClick={() => run('fit')} title="Show the whole sheet (⌘0)">Fit</button><span>{Math.round((px / (96 / 25.4)) * 100)}%</span>{cursor && <span>{cursor.p[0].toFixed(1)}, {cursor.p[1].toFixed(1)}</span>}{hover >= 0 && sheet.faces[hover] && (() => { const b = bounds(sheet.faces[hover].loop.map(i => sheet.pts[i])), { w, h } = between(sheet, plan, hover); return <span>{sheet.faces[hover].name ?? 'Panel'} {b.w.toFixed(1)} × {b.h.toFixed(1)} mm{w !== null && h !== null ? `, ${w.toFixed(1)} × ${h.toFixed(1)} between its walls` : w !== null || h !== null ? `, ${(w ?? h)!.toFixed(1)} between its walls` : ''}</span> })()}</div>
    </div>
  )
}

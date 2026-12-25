export type Pt = [number, number]
export type V3 = [number, number, number]
/** `add` and `peel` outline areas laid on top of the board; the rest shape the board itself. */
export const KINDS = ['cut', 'valley', 'mountain', 'perf', 'add', 'peel'] as const
export type Kind = typeof KINDS[number]
/** crease = pressed line (default), halfcut = cut part way from the outside, vgroove = V milled from the inside */
export type Method = 'halfcut' | 'vgroove'

/** One straight line, or a cubic curve when `c` holds control points. Millimetres, y up. */
export interface Seg { id: number; kind: Kind; p: Pt; q: Pt; c?: [Pt, Pt]; angle?: number; step?: number; method?: Method }

/**
 * Text placed on a panel or an add-on.
 * base: the panel that stays on the table, and where its part goes. glue: a glued flap. tear: a panel torn off by hand.
 * name: what to call a panel. board: material of this part. add / peel: describes the outlined area it sits in.
 */
export interface Mark {
  id: number; type: 'base' | 'glue' | 'tear' | 'name' | 'board' | 'add' | 'peel'; at: Pt
  pos?: V3; rot?: V3; via?: 'x' | 'y' | 'z'
  step?: number; text?: string
  /** Thickness added, peeled off, or of the board; mm */
  t?: number; material?: string; side?: 'inside' | 'outside'
  /** Flute or grain direction in degrees, 0 = along the sheet's width */
  grain?: number
}

export interface Doc {
  segs: Seg[]
  marks: Mark[]
  /** Board thickness, mm; a `board` mark overrides it for one part */
  board: number
  material: string
  /** Board the lines were drawn for; slots and fold gaps suit this thickness, whatever `board` says now */
  drawn?: number; drawnIn?: string
  /** Product weight in grams, and how many boxes stand on each other */
  load?: { g: number; stack: number }
  grain?: number
  /** Product inside the box: a plain rectangular block, width x depth x height, mm */
  block: V3
  /** Block offset from the centre of the base panel's surface */
  blockPos: V3
}

export const emptyDoc = (): Doc => ({ segs: [], marks: [], board: 1.5, material: 'E-flute', block: [100, 80, 30], blockPos: [0, 0, 0] })

const MM = 72 / 25.4
export const mm = (pt: number) => pt / MM
export const pt = (mm: number) => mm * MM

/** The published line styles. Dash lengths in mm. */
export const STYLE: Record<Kind, { color: string; dash: number[]; label: string; hint: string }> = {
  cut: { color: '#000000', dash: [], label: 'Cut', hint: 'solid black' },
  valley: { color: '#0000ff', dash: [3, 1.5], label: 'Fold up (valley)', hint: 'dashed blue' },
  mountain: { color: '#ff0000', dash: [4, 1.2, 0.6, 1.2], label: 'Fold down (mountain)', hint: 'dash-dot red' },
  perf: { color: '#00a651', dash: [0.5, 1], label: 'Tear line (perforation)', hint: 'dotted green, stays flat' },
  add: { color: '#ff8000', dash: [6, 1.5], label: 'Added piece', hint: 'long-dash orange, a piece stuck on' },
  peel: { color: '#e000a0', dash: [1.5, 1.5], label: 'Peeled area', hint: 'short-dash magenta, a layer peeled off' },
}
export const isFold = (k: Kind) => k === 'valley' || k === 'mountain'
export const isBoard = (k: Kind) => k !== 'add' && k !== 'peel'
/** A curved fold is creased but stays flat. */
export const foldAngle = (s: Seg) => (isFold(s.kind) && !s.c ? s.angle ?? 90 : 0)

let last = 0
export const newId = () => ++last

export const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1])
export const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const segPoints = (s: Seg): Pt[] => (s.c ? [s.p, ...s.c, s.q] : [s.p, s.q])
export const mapSeg = (s: Seg, f: (p: Pt) => Pt): Seg => ({ ...s, p: f(s.p), q: f(s.q), ...(s.c && { c: [f(s.c[0]), f(s.c[1])] as [Pt, Pt] }) })

export function bounds(pts: Pt[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
}

export function flatten(s: Seg, tol = 0.05): Pt[] {
  if (!s.c) return [s.p, s.q]
  const [a, b, c, d] = [s.p, s.c[0], s.c[1], s.q]
  const bend = (u: Pt, v: Pt, w: Pt) => Math.hypot(u[0] - 2 * v[0] + w[0], u[1] - 2 * v[1] + w[1])
  const n = Math.min(32, Math.max(2, Math.ceil(Math.sqrt((0.75 * Math.max(bend(a, b, c), bend(b, c, d))) / tol))))
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t
    return [0, 1].map(k => u ** 3 * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t ** 3 * d[k]) as Pt
  })
}

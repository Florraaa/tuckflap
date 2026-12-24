import { useEffect, useMemo, useRef, useState } from 'react'
import { ITEMS } from '../core/extras'
import { SIDES, foldRoom } from '../core/fold'
import { freeEdges, guess, suggest, type Flap } from '../core/grow'
import { strength } from '../core/strength'
import type { Patch } from '../core/layers'
import { MATERIALS, material } from '../core/materials'
import { perSheet, production } from '../core/production'
import { TEMPLATES, type Spec } from '../core/templates'
import { STYLE, bounds, dist, emptyDoc, flatten, foldAngle, isFold, segPoints, type Doc, type Pt, type Kind, type Mark, type Method, type V3 } from '../core/types'
import type { Role } from '../core/interpret'
import { issues, verdict } from './checks'
import { forgetRole, onChanged, openFile, reload, safeToReplace, setRole, setUnit } from './files'
import { chains, faceAt } from '../core/sheet'
import { HelpDialog, Line } from './Help'
import { Sheet2D } from './Sheet2D'
import { readLength } from '../core/units'
import { stage } from './stage'
import { DEFAULT_SPEC, commit, cover, dropDraft, editPatch, fromTemplate, get, growPanels, load, lostDraft, moveBy, offsetCopy, stretched, panelMark, patchFolds, patchSegs, pickedPatch, placePart, preview, recover, remove, resizePatch, resizeSelected, round, corners, run, saveMaterial, scaleAll, selectPatch, set, setKind, startWithBase, subscribe, toast, undo, use, type Board, type Tool } from './store'

const KINDS: Kind[] = ['cut', 'valley', 'mountain', 'perf', 'add', 'peel']
const fix = (v: number) => String(+v.toFixed(2))

/** Number box: commits on Enter or blur, arrow keys step. */
function Num({ label, value, onChange, unit = 'mm', min = -Infinity, max = Infinity, step = 1, placeholder, title, onEnter }: { title?: string; /** Enter also does this, with the number as typed */ onEnter?: (v: number) => void;  label: string; value: number | undefined; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null), shown = text ?? (value === undefined ? '' : fix(value)), dropped = useRef(false)
  const apply = (raw: string) => { const v = readLength(raw, unit); setText(null); if (v === null) return raw.trim() ? toast(`“${raw.trim()}” is not a ${unit === 'mm' ? 'length' : 'number'}. Try 42, 4.2 cm or 1 5/8 in.`, true) : undefined; const c = +Math.min(max, Math.max(min, v)).toFixed(3); if (c !== +v.toFixed(3)) toast(`The ${c < v ? 'largest' : 'smallest'} is ${fix(c)}${unit && ` ${unit}`}.`); if (c !== value) onChange(c) }
  return (
    <label className="num" title={title}><span>{label}</span>
      <input inputMode="decimal" value={shown} placeholder={placeholder} aria-label={label} onChange={e => setText(e.target.value)} onFocus={e => e.target.select()} onBlur={e => { if (!dropped.current && text !== null) apply(e.target.value); dropped.current = false }}
        onKeyDown={e => { if (e.key === 'Enter') { const v = readLength(e.currentTarget.value, unit); e.currentTarget.blur(); if (v !== null) onEnter?.(v) } // blur commits, and gives ⌘Z back to the drawing
          if (e.key === 'Escape') { dropped.current = true; e.stopPropagation(); e.preventDefault() /* or the window around it closes */; setText(null); e.currentTarget.blur() } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); apply(String((parseFloat(shown) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))) } }} />
      <i>{unit}</i></label>
  )
}
const Section = ({ title, children, tone }: { title: string; children: React.ReactNode; tone?: string }) => <section className={tone}><h2>{title}</h2>{children}</section>

function MaterialPick({ value, onPick, all, none }: { value: string | undefined; onPick: (name: string | undefined) => void; all?: boolean; none?: string }) {
  const odd = value && !MATERIALS.some(m => m.name === value)
  return <label className="num pick"><span>Material</span><select value={value ?? ''} onChange={e => (e.target.value === '+' ? set({ onMaterial: onPick }) : onPick(e.target.value || undefined))}>
    {none && <option value="">{none}</option>}{odd && <option>{value}</option>}
    {all && <optgroup label="Sheets and extras">{MATERIALS.filter(m => m.use === 'add').map(m => <option key={m.name}>{m.name}</option>)}</optgroup>}
    <optgroup label="Board">{MATERIALS.filter(m => m.use === 'board').map(m => <option key={m.name} value={m.name}>{m.name}, {fix(m.t)} mm{m.hint && `: ${m.hint}`}</option>)}</optgroup><option value="+">New material…</option></select></label>
}
/** One of a few options, side by side. */
function Choice<T extends string | number | undefined>({ label, value, options, onPick }: { label: string; value: T | undefined; options: [T, string][]; onPick: (v: T) => void }) {
  return <div className="choice"><span>{label}</span><div className="seg-ctl" role="group" aria-label={label}>{options.map(([v, n]) => <button key={n} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onPick(v)}>{n}</button>)}</div></div>
}
const GRAIN: [number | undefined, string][] = [[undefined, 'Not set'], [0, 'Across ↔'], [90, 'Up ↕']]
/** Which side is which, seen as the finished box will stand. */
function BlockSketch({ block: [w, d, h] }: { block: V3 }) {
  const k = 62 / Math.max(w + d * 0.5, h + d * 0.35), W = w * k, D = [d * k * 0.5, d * k * 0.35], H = h * k, x = (240 - W - D[0]) / 2, y = 84
  return <svg className="sketch" viewBox={`0 ${y - H - D[1] - 6} 240 ${H + D[1] + 26}`} aria-hidden><path d={`M${x} ${y}h${W}v${-H}h${-W}zM${x} ${y - H}l${D[0]} ${-D[1]}h${W}l${-D[0]} ${D[1]}M${x + W} ${y}l${D[0]} ${-D[1]}v${-H}`} /><text x={x + W / 2} y={y + 14}>Width (front)</text><text x={x + W + D[0] / 2 + 8} y={y - D[1] / 2 + 8} className="start">Depth</text><text x={x - 6} y={y - H / 2 + 4} className="end">Height</text></svg>
}
function SpecFields({ spec, onChange, insert }: { spec: Spec; onChange: (s: Spec) => void; insert?: boolean }) {
  const dim = (i: number) => (v: number) => onChange({ ...spec, block: spec.block.map((x, j) => (j === i ? v : x)) as V3 })
  const usual = material(spec.material ?? 'E-flute').t
  return <>
    <div className="row3">{['Width', 'Depth', 'Height'].map((l, i) => <Num key={l} label={l} value={spec.block[i]} min={1} max={2000} onChange={dim(i)} />)}</div>
    <button className="link" onClick={() => onChange({ ...spec, block: [spec.block[1], spec.block[0], spec.block[2]] })}>Swap width and depth</button>
    <MaterialPick value={spec.material ?? 'E-flute'} onPick={n => onChange({ ...spec, material: n, board: material(n).t })} />
    <div className="row2"><Num label="Board thickness" title="Measure your real sheet and type it here." value={spec.board} min={0.1} max={10} step={0.1} onChange={board => onChange({ ...spec, board })} /><Num label="Space each side" title="Free space between the product and each wall. Sample too tight? 0.5 more here makes the inside 1 mm wider." value={spec.clearance} min={0} max={100} step={0.5} onChange={clearance => onChange({ ...spec, clearance })} /></div>
    {Math.abs(spec.board - usual) > usual * 0.35 && <p className="hint">{spec.material ?? 'E-flute'} is usually {fix(usual)} mm.</p>}
    <p className="hint">{spec.clearance <= 2 ? 'Snug fit, no cushioning.' : 'Leaves room for padding.'} Fragile things sent by post need far more, or an outer box.</p>
    {insert && <div className="row2"><Num label="Insert margin" value={spec.insert && Math.max(spec.insert, spec.board + 5)} min={0} max={200} onChange={i => onChange({ ...spec, insert: i })} /><p className="hint">0 leaves the insert out. The least is board + 5 mm</p></div>}
    <Num label="Padding under product" value={spec.pad ?? 0} min={0} max={200} onChange={pad => onChange({ ...spec, pad })} />
  </>
}

const middleOf = (doc: Doc, sel: Set<number>): Pt => { const b = bounds(doc.segs.filter(s => sel.has(s.id)).flatMap(segPoints)); return [b.cx, b.cy] }
/** The selected lines make one closed shape of their own. */
const closedShape = (doc: Doc, sel: Set<number>) => { const ends = doc.segs.filter(s => sel.has(s.id)).flatMap(s => [s.p, s.q]); return ends.length > 5 && ends.every(p => ends.filter(q => dist(p, q) < 0.01).length === 2) }
/** Shown when free edges are picked: the fold allowance is worked out, not left to the user. */
function GrowPanel() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), sel = use(s => s.sel), edges = useMemo(() => freeEdges(doc, sheet, sel), [doc, sheet, sel]), [typed, setTyped] = useState<number>(), [kind, setKind] = useState<Flap>()
  useEffect(() => { setTyped(undefined); setKind(undefined) }, [sel])
  if (!edges.length || sheet.faces.some(f => f.holes.length && edges.every(e => f.id === e.face) && faceAt(sheet, middleOf(doc, sel)) === undefined && edges.length > 2)) return null // the edge of a window is no place for a wall
  const e = edges[0], as = e.onBase ? 'panel' : kind ?? guess(sheet, e), length = typed ?? suggest(doc, sheet, e, as), many = edges.length > 1, takes = foldRoom(e.t)
  return <><h3>{e.onBase ? 'Fold up a wall' : 'Fold on another panel'}</h3>{!e.onBase && <Choice<Flap> label="Add a" value={as} options={[['panel', 'Panel'], ['glue', 'Glue flap'], ['tuck', 'Tuck flap']]} onPick={k => { setKind(k); setTyped(undefined) }} />}<div className="row2"><Num label="Length from fold" value={length} min={1} onChange={setTyped} /><button onClick={() => growPanels(length, as)}>{(w => many ? `Add ${edges.length} ${w}s` : `Add ${w}`)(e.onBase ? 'wall' : as === 'panel' ? 'panel' : 'flap')}</button></div>
    <p className="hint">{as === 'glue' ? 'Glued to the inside of the wall beside it. It takes up one board thickness there.' : as === 'tuck' ? `Lies outside the wall it meets. To slide it in behind, make the lid ${fix(e.t * 1.5)} mm shorter first.` : `${fix(length - takes)} mm of it is inside the box; the fold takes ${fix(takes)} mm on this board.`}</p></>
}

/** What to do once a tool is chosen */
const TELL: Partial<Record<Tool, [string, string]>> = {
  stretch: ['Stretch points', 'Drag a box around the corners you want to move. Then drag them, or type how far.'], measure: ['Measure', 'Click two points to see how far apart they are.'],
  base: ['Mark the base panel', 'Click the panel that stays flat on the table.'], glue: ['Mark a glue flap', 'Click a flap to mark it as glued, or to clear the mark.'],
}
function SelectionPanel() {
  const sel = use(s => s.sel), doc = use(s => s.doc), nodes = use(s => s.nodes), sheet = use(s => s.sheet), kind = use(s => s.kind)
  const [gap, setGap] = useState(5), [r, setR] = useState(3), [by, setBy] = useState<[number, number]>([0, 0]), [real, setReal] = useState<number>()
  const segs = doc.segs.filter(s => sel.has(s.id)), folds = segs.filter(s => isFold(s.kind) && !s.c), one = segs.length === 1 && !segs[0].c ? segs[0] : null
  const same = <T,>(v: T[]) => (new Set(v).size === 1 ? v[0] : undefined), angle = same(folds.map(s => s.angle ?? 90)), step = same(folds.map(s => s.step)), now = segs.length ? same(segs.map(s => s.kind)) : kind
  useEffect(() => setReal(undefined), [sel]); useEffect(() => setBy([0, 0]), [nodes])
  const held = useRef<Doc | null>(null) // the drawing when the angle slider was picked up: one drag is one undo step
  const hold = () => { (document.activeElement as HTMLElement | null)?.blur(); held.current = get().doc; /* after a number still being typed has been taken in */ for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, drop) }, drop = () => { for (const e of ['pointerup', 'pointercancel']) window.removeEventListener(e, drop); const was = held.current; held.current = null; if (was && get().doc !== was) commit(get().doc, {}, was) }
  const patch = use(pickedPatch), face = use(s => s.face), tool = use(s => s.tool), sides = use(s => s.sides)
  if (tool === 'place') return <Palette />
  if (patch) return <PatchPanel patch={patch} />
  if (face >= 0 && sheet.faces[face]?.part >= 0 && !sel.size) return <PanelPanel face={face} />
  if (nodes.length) return <Section title={`${nodes.length} point${nodes.length > 1 ? 's' : ''}`}><p className="hint">Drag a point to stretch the lines attached to it, or type a distance and press Return.</p><div className="row2"><Num label="Right" value={by[0]} onChange={v => setBy([v, by[1]])} onEnter={v => moveBy(v, by[1])} /><Num label="Up" value={by[1]} onChange={v => setBy([by[0], v])} onEnter={v => moveBy(by[0], v)} /></div><button className="wide" onClick={() => moveBy(...by)}>Move points</button></Section>
  const told = TELL[tool]
  if (told && !segs.length) return <Section title={told[0]}><p className="hint">{told[1]}</p></Section>
  if (tool === 'select' && !segs.length && sheet.parts.length) return null // nothing here to style: leave the room to the box and its checks
  const shape = closedShape(doc, sel) ? bounds(segs.flatMap(segPoints)) : null, turns = corners().length
  return (
    <Section title={segs.length ? `${segs.length} line${segs.length > 1 ? 's' : ''} selected` : 'Line style'}>
      <div className="kinds">{KINDS.map((k, i) => <button key={k} className={now === k ? 'on' : ''} aria-pressed={now === k} onClick={() => setKind(k)} title={`${STYLE[k].hint} (${i + 1})`}><Line kind={k} />{STYLE[k].label}</button>)}</div>
      {tool === 'circle' && <Num label="Sides, 0 for a circle" unit="" value={sides} min={0} max={12} onChange={v => set({ sides: v < 3 ? 0 : Math.round(v) })} />}
      {shape && <div className="row2"><Num label="Width" value={shape.w} min={0.5} onChange={w => resizeSelected(w, shape.h)} /><Num label="Height" value={shape.h} min={0.5} onChange={h => resizeSelected(shape.w, h)} /></div>}
      {folds.length > 0 && <>
        <div className="row2"><Num label="Fold angle" unit="°" value={angle} placeholder="mixed" min={0} max={180} step={5} onChange={a => patchFolds(s => ({ ...s, angle: a }))} /><Num label="Fold order" unit="" value={step} placeholder="auto" min={1} max={99} onChange={v => patchFolds(s => ({ ...s, step: Math.round(v) }))} /></div>
        <input type="range" min={0} max={180} step={5} value={angle ?? 90} aria-label="Fold angle" onPointerDown={hold} onChange={e => patchFolds(s => ({ ...s, angle: +e.target.value }), held.current ? preview : commit)} />
        <Choice<Method | undefined> label="Made by" value={same(folds.map(s => s.method))} options={[[undefined, 'Crease'], ['halfcut', 'Half cut'], ['vgroove', 'V groove']]} onPick={m => patchFolds(({ method: _, ...s }) => (m ? { ...s, method: m } : s))} />
        {folds.some(s => s.step !== undefined) && <button className="link" onClick={() => patchFolds(({ step: _, ...s }) => s)}>Use automatic order</button>}
      </>}
      {one && <div className="row2"><Num label="Length" value={dist(one.p, one.q)} min={0.1} step={1} onChange={l => { const k = l / dist(one.p, one.q) - 1; commit(stretched(doc, [one.q], (one.q[0] - one.p[0]) * k, (one.q[1] - one.p[1]) * k)) /* joined lines follow */ }} /><Num label="True length" value={real} placeholder="rescale" min={0.1} onChange={v => { setReal(v); scaleAll(v / dist(one.p, one.q)) }} /></div>}
      {one && <p className="hint">Length changes this line. True length rescales the whole drawing, for files that were not drawn 1:1.</p>}
      <GrowPanel />
      {segs.some(s => !s.c) && <div className="row2"><Num label="Parallel copy at" value={gap} onChange={setGap} /><button onClick={() => offsetCopy(gap)}>Offset copy</button></div>}
      {turns > 0 && <div className="row2"><Num label="Corner radius" value={r} min={0.1} onChange={setR} /><button onClick={() => round(r)}>{turns > 1 ? `Round ${turns} corners` : 'Round corner'}</button></div>}
      {segs.length > 0 && <div className="actions"><button onClick={() => run('split')}>Split at crossings</button><button onClick={() => run('mirror-x')}>Mirror</button><button onClick={() => run('rotate')}>Rotate 90°</button></div>}
      {!segs.length && sheet.faces.length === 0 && <p className="hint">Draw the bottom of the box as a closed shape with the rectangle tool, then press Add walls. Type a number while drawing to set an exact length.</p>}
    </Section>
  )
}

function Palette() {
  const p = use(s => s.placing), item = ITEMS.find(i => i.id === p.id)!, to = (change: Partial<typeof p>) => set({ placing: { ...p, ...change } })
  return <Section title="Add or take away">
    {(['Stick on', 'Take away'] as const).map(g => <div key={g} className="palette"><h3>{g}</h3><div>{ITEMS.filter(i => i.group === g).map(i => <button key={i.id} className={i.id === p.id ? 'on' : ''} aria-pressed={i.id === p.id} title={i.hint} onClick={() => to({ id: i.id, w: i.w, h: i.h, side: i.add?.side ?? 'inside' })}>{i.name}</button>)}</div></div>)}
    <p className="hint">{item.hint && `${item.hint}. `}{item.edge ? 'Click near a cut edge of the flat drawing.' : 'Click on a panel of the flat drawing. It snaps to the middle.'} Hold Shift to place several.</p>
    <div className="row2">{item.id !== 'tear' && <Num label={item.round === 'full' && item.w === item.h ? 'Diameter' : item.edge ? 'Along the edge' : 'Width'} value={p.w} min={0.5} onChange={w => to({ w, ...(item.round === 'full' && item.w === item.h && { h: w }) })} />}{!(item.round === 'full' && item.w === item.h) && <Num label={item.id === 'tear' ? 'Strip width' : item.edge ? 'Across the edge' : 'Height'} value={p.h} min={0.5} onChange={h => to({ h })} />}</div>
    {item.add && <Choice label="Goes on the" value={p.side} options={[['inside', 'Inside'], ['outside', 'Outside']]} onPick={side => to({ side })} />}
    {!item.edge && item.w !== item.h && <button className="wide" onClick={() => to({ turned: !p.turned })}>Turn 90° (X){p.turned ? ', turned' : ''}</button>}
  </Section>
}

function PatchPanel({ patch: p }: { patch: Patch }) {
  const doc = use(s => s.doc), b = bounds(p.outer), add = p.kind === 'add', folds = doc.segs.filter(s => isFold(s.kind) && get().sel.has(s.id)).length
  return <Section title={add ? `${p.material.name}, ${fix(p.t)} mm` : `Peeled ${fix(p.t)} mm`}>
    {add && <MaterialPick all none="Same as the board" value={p.mark?.material} onPick={n => editPatch(p, { material: n, t: undefined })} />}
    <div className="row2"><Num label={add ? 'Thickness' : 'Depth peeled off'} value={p.t} min={0.01} step={0.1} onChange={t => editPatch(p, { t })} /><Num label="Happens at step" unit="" value={p.step} placeholder="before folding" min={0} max={99} onChange={v => editPatch(p, { step: Math.round(v) })} /></div>
    <Choice label={add ? 'Stuck to the' : 'Peeled from the'} value={p.side > 0 ? 'inside' : 'outside'} options={[['inside', 'Inside'], ['outside', 'Outside']]} onPick={side => editPatch(p, { side })} />
    {!folds && <div className="row2"><Num label="Width" value={b.w} min={0.5} onChange={w => resizePatch(p, w, b.h)} /><Num label="Height" value={b.h} min={0.5} onChange={h => resizePatch(p, b.w, h)} /></div>}
    {p.step !== undefined && <button className="link" onClick={() => editPatch(p, { step: undefined })}>{add ? 'Stick on before folding' : 'Peel before folding'}</button>}
    <div className="actions"><button onClick={() => run('duplicate')}>Duplicate</button><button onClick={() => run('rotate')}>Rotate 90°</button><button onClick={remove}>Delete</button></div>
  </Section>
}

function PanelPanel({ face }: { face: number }) {
  const sheet = use(s => s.sheet), layers = use(s => s.plan.layers), doc = use(s => s.doc), f = sheet.faces[face], part = sheet.parts[f.part], b = bounds(f.loop.map(i => sheet.pts[i])), [name, setName] = useState<string | null>(null)
  const net = f.area - f.holes.reduce((n, h) => n + Math.abs(h.reduce((s, i, k) => { const p = sheet.pts[i], q = sheet.pts[h[(k + 1) % h.length]]; return s + p[0] * q[1] - q[0] * p[1] }, 0) / 2), 0), on = layers.patches.filter(p => p.faces.includes(face))
  const board = doc.marks.find(m => m.type === 'board' && faceAt(sheet, m.at)?.part === f.part)
  const own = (change: Partial<Mark>) => panelMark('board', board ? faceAt(sheet, board.at)!.id : part.base, { t: part.t, material: part.material.name, ...change })
  useEffect(() => setName(null), [face])
  return <Section title={f.name ?? 'Panel'}>
    <label className="num"><span>Name</span><input value={name ?? f.name ?? ''} placeholder="For checks, steps and 3D files" onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} onBlur={() => { if (name !== null && name.trim() !== (f.name ?? '')) panelMark('name', face, name.trim() ? { text: name.trim() } : null); setName(null) }} /></label>
    <p className="hint">{b.w.toFixed(1)} × {b.h.toFixed(1)} mm, {(net / 100).toFixed(1)} cm²</p>
    <div className="actions"><button onClick={() => cover(face, 'add', part.t / 2 + 0.5, { side: 'inside' })}>Reinforce panel</button><button onClick={() => cover(face, 'add', 0, { side: 'outside', material: 'Paper' })}>Cover with paper</button><button onClick={() => cover(face, 'peel', 0, { side: 'inside', t: part.t / 2 })}>Peel a layer off</button></div>
    <label className="check"><input type="checkbox" checked={f.glue} onChange={() => panelMark('glue', face, f.glue ? null : {})} />Glue flap</label>
    <label className="check"><input type="checkbox" checked={!!f.tear} onChange={() => panelMark('tear', face, f.tear ? null : {})} />Torn off by hand to open</label>
    {f.tear && <Num label="Torn off at step" unit="" value={f.tear.step} placeholder="last" min={1} max={99} onChange={v => panelMark('tear', face, { step: Math.round(v) })} />}
    {on.length > 0 && <div className="on-it">{on.map((p, i) => <button key={i} className="link" onClick={() => selectPatch(p)}>{p.kind === 'add' ? `${p.material.name}, ${fix(p.t)} mm ${p.side > 0 ? 'inside' : 'outside'}` : `Peeled ${fix(p.t)} mm ${p.side > 0 ? 'inside' : 'outside'}`}</button>)}</div>}
    {sheet.parts.length > 1 && <><h3>Board of this part</h3><MaterialPick value={part.material.name} onPick={n => own({ material: n, t: material(n).t })} /><Num label="Thickness" value={part.t} min={0.1} max={10} step={0.1} onChange={t => own({ t })} /></>}
  </Section>
}

function BoxPanel() {
  const origin = use(s => s.origin), doc = use(s => s.doc), grain = <Choice label={material(doc.material).flute ? 'Flutes run' : 'Grain runs'} value={doc.grain} options={GRAIN} onPick={g => commit({ ...doc, grain: g })} />
  if (origin) { const t = TEMPLATES.find(t => t.id === origin.id)!; return <Section title={t.name}><label className="num pick"><span>Box type</span><select value={origin.id} onChange={e => fromTemplate(e.target.value, origin.spec, true)}>{TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><SpecFields spec={origin.spec} insert={t.usesInsert} onChange={spec => fromTemplate(origin.id, spec, true)} />{grain}<p className="hint">The box follows these numbers, and so do strips, tape and other pieces stuck on. Cutting a window, hole, notch or tear strip, or moving a line, fixes the size and board. Set those first.</p></Section> }
  const dim = (i: number) => (v: number) => commit({ ...doc, block: doc.block.map((x, j) => (j === i ? v : x)) as V3 }), off = (i: number) => (v: number) => commit({ ...doc, blockPos: doc.blockPos.map((x, j) => (j === i ? v : x)) as V3 })
  return (
    <><Section title="Board">
      <MaterialPick value={doc.material} onPick={n => n && commit({ ...doc, material: n, board: material(n).t })} />
      <Num label="Board thickness" value={doc.board} min={0.1} max={10} step={0.1} onChange={board => commit({ ...doc, board })} />
      {grain}
    </Section><Section title="Product">
      <p className="hint">{doc.segs.length ? 'These numbers describe the product. The box stays as it is drawn.' : 'What goes in the box, as a plain block.'}</p>
      <div className="row3">{['Width', 'Depth', 'Height'].map((l, i) => <Num key={l} label={l} value={doc.block[i]} min={1} max={2000} onChange={dim(i)} />)}</div>
      <div className="row3">{['Shift X', 'Shift Y', 'Lift'].map((l, i) => <Num key={l} label={l} value={doc.blockPos[i]} step={0.5} onChange={off(i)} />)}</div>
    </Section></>
  )
}

function PartsPanel() {
  const parts = use(s => s.sheet.parts)
  if (parts.length < 2) return null
  return <Section title="Assembly">{parts.map((p, i) => {
    const pos = p.mark?.pos ?? [0, 0, 0], rot = p.mark?.rot ?? [0, 0, 0], put = (a: V3, j: number, v: number) => a.map((x, k) => (k === j ? v : x)) as V3
    return <details key={i}><summary onClick={() => set({ face: p.base })}>Part {i + 1}{i === 0 ? ', stays put' : ''}</summary>
      <div className="row3">{['X', 'Y', 'Z'].map((l, j) => <Num key={l} label={l} value={pos[j]} onChange={v => placePart(i, { pos: put(pos as V3, j, v) })} />)}</div>
      <div className="row3">{['Turn X', 'Turn Y', 'Turn Z'].map((l, j) => <Num key={l} label={l} unit="°" step={90} value={rot[j]} onChange={v => placePart(i, { rot: put(rot as V3, j, v) })} />)}</div>
      {i > 0 && <div className="seg-ctl" role="group" aria-label="Slides in along">{(['z', 'x', 'y'] as const).map(a => <button key={a} className={(p.mark?.via ?? 'z') === a ? 'on' : ''} onClick={() => placePart(i, { via: a })}>{a === 'z' ? 'From above' : `Along ${a.toUpperCase()}`}</button>)}</div>}
    </details>
  })}</Section>
}

const words = (names: string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
/** Which board, and where the box is weak. A comparison and a test to do, never a rating. */
function StrengthPanel() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), layers = use(s => s.plan.layers), report = use(s => s.report), sized = use(s => s.sized)
  if (!sized || !sheet.hinges.length) return null
  const s = strength(doc, sheet, report, production(doc, sheet, layers).weight), load = (c: Partial<NonNullable<Doc['load']>>) => commit({ ...doc, load: { ...{ g: 0, stack: 10 }, ...doc.load, ...c } }), x = (v: number) => (Math.abs(v - 1) < 0.05 ? 'the same' : `${v < 10 ? v.toFixed(1) : v.toFixed(0)}×`)
  return <Section title="Strength, rough estimate">
    <div className="row2"><Num label="Product weight" unit="g" value={doc.load?.g || undefined} placeholder="not set" min={1} max={100000} onChange={g => load({ g })} /><Num label="Boxes in a stack" unit="" value={doc.load?.stack ?? 10} min={1} max={50} onChange={v => load({ stack: Math.round(v) })} /></div>
    {s.weakest.length > 0 && <p>Weakest: {words(s.weakest.map(w => w.side))}, {s.weakest[0].layers} layer{s.weakest[0].layers === 1 ? '' : 's'}{s.weakest.some(w => w.holed) && ' with an opening'}.</p>}
    {s.refuse ? <p className="hint">{s.refuse}</p> : !!doc.load?.g && s.carries !== null && <p>The bottom box carries {s.carries.toFixed(1)} kg. To test it, stand {Math.ceil(s.carries)} kg on a closed sample overnight.</p>}
    {s.boards.length > 0 && <table className="fit"><caption>Other boards, against this one</caption><thead><tr><th>Board</th><th>Stacking</th><th>Floor stiffness</th></tr></thead><tbody>{s.boards.map(b => <tr key={b.name}><th>{b.name}</th><td>{x(b.stack)}</td><td>{x(b.floor)}</td></tr>)}</tbody></table>}
    <p className="hint">For boards of the same grade. No load limit is given: the usual formula does not hold for low or special boxes. Says nothing about drops.</p>
  </Section>
}

const stock = (): { w: number; h: number; gap: number } => { try { return JSON.parse(localStorage.getItem('stock') ?? '') } catch { return { w: 1000, h: 700, gap: 5 } } }
function ProductionPanel() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), layers = use(s => s.plan.layers), [from, setFrom] = useState(stock)
  if (!sheet.parts.length) return null
  const p = production(doc, sheet, layers), n = perSheet(p.blank, from, from.gap, doc.grain !== undefined), used = (n * p.rows.filter(r => r.what !== 'Added').reduce((a, r) => a + r.area, 0) * 100) / (from.w * from.h)
  const put = (c: Partial<typeof from>) => { const v = { ...from, ...c }; localStorage.setItem('stock', JSON.stringify(v)); setFrom(v) }
  return <Section title="Production">
    <table className="fit"><thead><tr><th>Piece</th><th>Size, mm</th><th>Weight</th></tr></thead><tbody>{p.rows.map((r, i) => <tr key={i}><th>{r.count > 1 ? `${r.count} × ` : ''}{r.what === 'Added' ? r.material : r.what}</th><td>{r.w.toFixed(0)} × {r.h.toFixed(0)}</td><td>{r.weight.toFixed(1)} g</td></tr>)}</tbody></table>
    <p className="hint">About {p.weight.toFixed(0)} g in all. Cutting {(p.cut / 1000).toFixed(2)} m, folding {(p.fold / 1000).toFixed(2)} m.</p>
    <div className="row3"><Num label="Stock width" value={from.w} min={10} step={10} onChange={w => put({ w })} /><Num label="Height" value={from.h} min={10} step={10} onChange={h => put({ h })} /><Num label="Gap" value={from.gap} min={0} onChange={gap => put({ gap })} /></div>
    <p>{n ? `${n} per sheet in straight rows, ${(used * 100).toFixed(0)}% used` : 'The blank does not fit on this sheet'}</p>
  </Section>
}

const UNITS: [number, string][] = [[1, 'mm'], [10, 'cm'], [25.4, 'inch'], [25.4 / 72, 'pt'], [25.4 / 96, 'px']]
function StylesPanel() {
  const styles = use(s => s.styles), notes = use(s => s.notes), per = use(s => s.raw?.guess), size = use(s => s.sheet.pts.length ? s.sheet : null), b = size && bounds(size.pts)
  if (!styles.length) return null
  return <Section title="Lines in this file" tone={styles.some(s => s.unsure) || per !== undefined ? 'warn' : ''}>
    {per !== undefined && <><p>This file does not state its size.{b && ` It opened ${b.w.toFixed(0)} × ${b.h.toFixed(0)} mm flat.`} If that is wrong, pick its unit:</p><Choice label="One unit is" value={UNITS.find(([v]) => Math.abs(v - per) < 1e-6)?.[0]} options={UNITS} onPick={setUnit} /></>}
    {styles.some(s => s.unsure) && <p>We are not sure what some of these lines are. Pick a meaning for each one marked. <button className="link" onClick={() => run('help')}>How lines are read</button></p>}
    {styles.map(s => <div className="style" key={s.key}><svg width="34" height="10"><path d="M1 5H33" stroke={s.color} strokeWidth="1.8" strokeDasharray={s.dash.map(d => d * 2).join(' ')} /></svg><span title={s.layer}>{s.count}×{s.layer && ` ${s.layer}`}</span>
      <select value={s.role} aria-label={`Meaning of ${s.color} line`} className={s.unsure ? 'unsure' : ''} onChange={e => setRole(s.key, e.target.value as Role)}>{KINDS.map(k => <option key={k} value={k}>{STYLE[k].label}</option>)}<option value="ignore">Ignore</option></select>{s.again && <p className="hint again">Same answer as last time. <button className="link" onClick={() => forgetRole(s.key)}>Forget it</button></p>}</div>)}
    {notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
  </Section>
}

function CheckPanel() {
  const sheet = use(s => s.sheet), r = use(s => s.report), doc = use(s => s.doc), plan = use(s => s.plan), sized = use(s => s.sized), old = use(s => s.ghost), { hinges } = plan.layers
  use(s => s.origin)
  if (!doc.segs.length) return null
  const list = issues(get())
  const now = old && production(doc, sheet, plan.layers).weight - old.weight, plus = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`
  return <div id="check"><Section title="Check">
    {old ? <div className="versus"><b>Against {old.name}</b><span>Width {plus(r.size[0] - old.size[0])}, depth {plus(r.size[1] - old.size[1])}, height {plus(r.size[2] - old.size[2])} mm outside</span><span>Weight {plus(now!)} g</span><button className="link" onClick={() => run('compare-off')}>Stop comparing</button></div> : sheet.parts.length > 0 && <button className="link" onClick={() => run('compare-now')}>Compare changes from here</button>}
    {sheet.parts.length > 0 && <>
      {sized && <table className="fit"><thead><tr><th>Side</th><th>Space</th><th title="How much board stands on this side. A count, not a strength rating.">Board</th></tr></thead><tbody>{SIDES.map(side => { const v = r.clearance[side], w = r.wall[side]; return <tr key={side}><th>{side[0].toUpperCase() + side.slice(1)}</th><td className={v !== null && v < -0.01 ? 'bad' : ''}>{v === null ? 'open' : side === 'bottom' && Math.abs(v) < 0.05 ? 'rests on it' : `${(Math.abs(v) < 0.05 ? 0 : v).toFixed(1)} mm`}</td><td>{w.t ? `${w.layers} layer${w.layers === 1 ? '' : 's'}, ${fix(w.t)} mm${w.holed ? ', with a hole' : ''}` : 'none'}</td></tr> })}</tbody></table>}
      <p>Outside {r.size.map(v => (Math.round(v * 100) / 100).toFixed(1)).join(' × ')} mm</p><p className="hint">Wide, deep and high, closed. {sheet.faces.filter(f => f.part >= 0).length} panels, {new Set([...sheet.hinges.map(h => h.seg), ...hinges.map(h => h.seg)].filter(foldAngle).map(s => s.id)).size} folds.</p>
    </>}
    {list.map((i, k) => <div key={k} className={`issue ${i.bad ? 'bad' : ''}`}>{i.go ? <button className="link" onClick={e => { const el = e.currentTarget, y = el.getBoundingClientRect().top; i.go!(); requestAnimationFrame(() => { const box = el.closest('aside'); if (box) box.scrollTop += el.getBoundingClientRect().top - y }) /* the message stays where it was clicked */ }}>{i.text}</button> : <span>{i.text}</span>}{!!i.fixes?.length && <div className="actions">{i.fixes.map(([t, f]) => <button key={t} onClick={f}>{t}</button>)}</div>}</div>)}
    {!list.length && <p className={verdict(get()).tone}>{verdict(get()).text}</p>}
    {sheet.parts.length > 0 && !list.some(i => i.bad) && <p className="hint">{loose(get()) ? 'No glue flap is marked, so plan how the corners hold: tape, flaps or locks. ' : ''}Corners, closing and strength need a sample to prove.</p>}
  </Section></div>
}
/** Walls stand up, but nothing in the drawing says what holds them together. */
const loose = ({ sheet, plan }: ReturnType<typeof get>) => { const base = sheet.parts[0].base; return plan.joints.filter(j => j.hinge >= 0 && j.parent === base && j.angle).length > 2 && !sheet.faces.some(f => f.glue || f.holes.length) }
/** Always in view: the answer to "is this box all right?" */
function Status() {
  use(s => s.report); use(s => s.origin); use(s => s.sized); const some = use(s => s.sheet.parts.length > 0 || s.doc.segs.length > 0)
  if (!some) return null
  const v = verdict(get())
  return <button className={`status ${v.tone}`} onClick={() => document.getElementById('check')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>{v.text}</button>
}

const TOOLS: [Tool, string, string, string][] = [
  ['select', 'Select', 'V', 'M5 3l12 9-5.5 1L9 18.500z'], ['stretch', 'Stretch points', 'S', 'M3 6h6v10H3zM12 11h7m-3-3 3 3-3 3'], ['line', 'Line', 'L', 'M4 18 18 4'], ['rect', 'Rectangle', 'R', 'M4 6h14v10H4z'], ['circle', 'Circle', 'C', 'M11 4a7 7 0 1 0 .01 0z'],
  ['place', 'Add or take away', 'A', 'M11 4v14M4 11h14'],
  ['measure', 'Measure', 'M', 'M2 14 14 2l6 6L8 20zM6 10l2 2m1-5 3 3m0-6 2 2'], ['base', 'Mark the base panel', 'B', 'M3 17h16M6 13V6h10v7z'], ['glue', 'Mark a glue flap', 'G', 'M4 5h14v12H4zM4 11l6-6M4 17 16 5M10 17l8-8'],
]

function Stage3D() {
  const host = useRef<HTMLDivElement>(null), t = use(s => s.t), playing = use(s => s.playing), plan = use(s => s.plan), parts = use(s => s.sheet.parts.length), colour = use(s => s.colour), xray = use(s => s.xray), block = use(s => s.showBlock)
  useEffect(() => {
    const off = stage.mount(host.current!); stage.update(get()); stage.onPick = (on, h) => { const s = get(), f = on?.face ?? -1; if (h) { if (f !== s.hover) set({ hover: f }) } else if (s.tool === 'place') toast('Click the same panel on the flat drawing to place it.'); else if (on && on.patch >= 0) selectPatch(s.plan.layers.patches[on.patch]); else set({ face: f, sel: new Set(), nodes: [] }) }
    const un = subscribe(() => stage.update(get()))
    return () => { un(); off() }
  }, [])
  const way = useRef(1)
  useEffect(() => {
    if (!playing) return
    const from = get().t
    way.current = from >= get().plan.stages.length ? -1 : from <= 0 ? 1 : way.current // a paused run carries on the way it was going
    // The first frame only sets the clock: its timestamp is often older than performance.now(), which would count as arrived
    let last = 0, id = requestAnimationFrame(function tick(now) {
      const end = get().plan.stages.length, t = Math.min(end, Math.max(0, get().t + (way.current * (last ? now - last : 0)) / 900)), on = way.current > 0 ? t < end : t > 0; last = now
      set({ t, playing: on }); if (on) id = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(id)
  }, [playing])
  const views: [string, [number, number, number]][] = [['Corner', [0.5, -0.8, 0.65]], ['Top', [0, -0.001, 1]], ['Front', [0, -1, 0.02]], ['Side', [1, 0, 0.02]]]
  const n = plan.stages.length, name = t <= 0 ? 'Flat sheet' : t === plan.packed ? 'Closed' : t >= n ? 'Opened' : plan.stages[Math.min(n - 1, Math.floor(t))].text
  return (
    <div className="stage">
      <div ref={host} className="canvas" data-testid="stage" role="img" aria-label="The box folded in 3D" />
      <div className="stage-top">
        <div className="seg-ctl">{views.map(([n, d]) => <button key={n} onClick={() => stage.frame(d)}>{n}</button>)}</div>
        <div className="seg-ctl"><button className={block ? 'on' : ''} aria-pressed={block} onClick={() => set({ showBlock: !block })}>Block</button><button className={xray ? 'on' : ''} aria-pressed={xray} onClick={() => set({ xray: !xray })}>X-ray</button></div>
        <div className="swatches">{(['own', 'kraft', 'white', 'grey', 'black'] as Board[]).map(c => <button key={c} className={`${c} ${colour === c ? 'on' : ''}`} title={c === 'own' ? 'Colour of the material' : `Show as ${c}. Changes this view only`} aria-label={c === 'own' ? 'Colour of the material' : `Show as ${c}`} aria-pressed={colour === c} onClick={() => set({ colour: c })} />)}</div>
      </div>
      {!parts && <p className="empty">The folded box appears here once the outline is closed.</p>}
      {parts > 0 && n > 0 && <div className="timeline">
        <button className="play" onClick={() => run('play')} aria-label={playing ? 'Pause' : t >= n ? 'Unfold' : 'Fold'} title="Fold or unfold (⌘↩)"><svg width="14" height="14"><path d={playing ? 'M3 1v12M11 1v12' : 'M2 1l11 6-11 6z'} fill="currentColor" stroke="currentColor" strokeWidth={playing ? 3 : 0} /></svg></button>
        <div className="track"><input type="range" min={0} max={n} step={0.001} value={t} aria-label="Fold position" onChange={e => { way.current = 1; set({ t: +e.target.value, playing: false }) }}
          onKeyDown={e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d) { e.preventDefault(); way.current = 1; set({ t: Math.min(n, Math.max(0, d > 0 ? Math.floor(t + 1) : Math.ceil(t - 1))), playing: false }) } }} />{plan.stages.slice(0, -1).map((s, i) => <i key={i} title={s.text} className={i + 1 === plan.packed ? 'packed' : ''} style={{ left: `calc(7px + (100% - 14px) * ${(i + 1) / n})` }} />)}</div>
        <output title={name}>{name}</output>
      </div>}
    </div>
  )
}

function Thumb({ id, spec }: { id: string; spec: Spec }) {
  const { segs, b } = useMemo(() => { const segs = TEMPLATES.find(t => t.id === id)!.make(spec).segs; return { segs, b: bounds(segs.flatMap(segPoints)) } }, [id, spec]), pad = Math.max(b.w, b.h) * 0.04
  const cut = useMemo(() => chains(segs.filter(s => s.kind === 'cut')).map(c => 'M' + c.flatMap(s => flatten(s)).join('L')).join(''), [segs])
  return <svg viewBox={`${b.x0 - pad} ${-b.y1 - pad} ${b.w + 2 * pad} ${b.h + 2 * pad}`}><g transform="scale(1 -1)"><path d={cut} stroke="#1c1d1f" />{segs.filter(s => isFold(s.kind)).map(s => <path key={s.id} d={`M${s.p}L${s.q}`} stroke={STYLE[s.kind].color} strokeOpacity="0.75" />)}</g></svg>
}
/** Each style half open, taken from the app's own 3D view */
const PICTURES = import.meta.glob<string>('./cards/*.webp', { eager: true, query: '?url', import: 'default' })
function NewDialog() {
  const saved = useMemo((): { id: string; spec: Spec } => { try { return JSON.parse(localStorage.getItem('spec') ?? '') } catch { return { id: 'mailer', spec: DEFAULT_SPEC } } }, []), now = useMemo(() => { const { doc, origin } = get(); return origin ?? (doc.segs.length ? { id: saved.id, spec: { ...saved.spec, block: doc.block, board: doc.board, material: doc.material, pad: undefined } } : saved) }, [saved]) // what is on screen comes first
  const [id, setId] = useState(now.id), [spec, setSpec] = useState<Spec>(now.spec), first = !get().doc.segs.length, ref = useRef<HTMLDialogElement>(null), draft = useMemo(() => (first ? lostDraft() : null), [first])
  useEffect(() => { ref.current?.showModal() }, [])
  const go = async (f: () => void) => { if (await safeToReplace()) f() }
  const make = () => go(() => { fromTemplate(id, spec); void window.desk?.watch(null) })
  return (
    <dialog ref={ref} className="new" onCancel={() => set({ dialog: null })} aria-label="New box">
      <div className="left"><h1>What goes in the box?</h1><p>Give its size as a plain block, the way it lies in the box.</p>
        <BlockSketch block={spec.block} /><SpecFields spec={spec} onChange={setSpec} insert={TEMPLATES.find(t => t.id === id)?.usesInsert} />
        <div className="grow" />
        {draft && <button className="wide" onClick={recover}>Recover “{draft.name}”</button>}
        <button className="wide" onClick={() => { set({ dialog: null }); run('open') }}>Open a PDF, AI, SVG or DXF…</button>
        <button className="wide" onClick={() => go(() => { startWithBase(spec); void window.desk?.watch(null) })}>Draw from a base panel</button>
        <button className="wide" onClick={() => go(() => { load({ ...emptyDoc(), block: spec.block, board: spec.board, material: spec.material ?? 'E-flute' }, { name: 'Untitled box', tool: 'line' }); void window.desk?.watch(null) })}>Blank sheet</button></div>
      <div className="right"><div className="cards">{TEMPLATES.map(t => <button key={t.id} className={id === t.id ? 'on' : ''} aria-pressed={id === t.id} onClick={() => setId(t.id)} onDoubleClick={make}><div className="pic"><img src={PICTURES[`./cards/${t.id}.webp`]} alt="" /><Thumb id={t.id} spec={spec} /></div><b>{t.name}</b><span>{t.note}</span></button>)}</div>
        <footer>{!first && <button onClick={() => set({ dialog: null })}>Cancel</button>}<button className="primary" onClick={make}>Create box</button></footer></div>
    </dialog>
  )
}

function MaterialDialog() {
  const ref = useRef<HTMLDialogElement>(null), [m, setM] = useState({ name: '', t: 2, gsm: 600, color: '#c29a6b', flute: 0, use: 'board' as 'board' | 'add' }), to = (c: Partial<typeof m>) => setM({ ...m, ...c })
  useEffect(() => { ref.current?.showModal() }, [])
  const add = () => { const done = get().onMaterial, name = m.name.trim(); if (!name) return; saveMaterial({ name, t: m.t, color: m.color, density: m.gsm / m.t, use: m.use, ...(m.flute > 0 && { flute: m.flute }) }); set({ onMaterial: null }); done?.(name) }
  return <dialog ref={ref} className="material" aria-label="New material" onCancel={() => set({ onMaterial: null })}>
    <h1>New material</h1>
    <label className="num"><span>Name</span><input value={m.name} autoFocus onChange={e => to({ name: e.target.value.replace(/[#@°]/g, '') })} /></label>
    <div className="row2"><Num label="Usual thickness" value={m.t} min={0.01} step={0.1} onChange={t => to({ t })} /><Num label="Weight" unit="g/m²" value={m.gsm} min={0} step={10} onChange={gsm => to({ gsm })} /></div>
    <Choice label="Used as" value={m.use} options={[['board', 'Board'], ['add', 'Something stuck on']]} onPick={use => to({ use })} />
    <div className="row2"><Num label="Flute spacing, 0 if solid" value={m.flute} min={0} step={0.1} onChange={flute => to({ flute })} /><label className="num"><span>Colour</span><input type="color" value={m.color} onChange={e => to({ color: e.target.value })} /></label></div>
    <p className="hint">Kept on this Mac. Files carry the name and thickness.</p>
    <footer><button onClick={() => set({ onMaterial: null })}>Cancel</button><button className="primary" disabled={!m.name.trim()} onClick={add}>Add material</button></footer>
  </dialog>
}

export function App() {
  const dialog = use(s => s.dialog), making = use(s => !!s.onMaterial), tool = use(s => s.tool), name = use(s => s.name), dirty = use(s => s.dirty), stale = use(s => s.stale), note = use(s => s.toast), linked = use(s => !!s.file && !s.dirty)
  const [split, setSplit] = useState(0.52), main = useRef<HTMLElement>(null), side = useRef<HTMLElement>(null), picked = use(s => s.sel), face = use(s => s.face)
  // Options for something picked on the sheet or in 3D appear at the top: show them. A click inside the panel keeps its place
  const within = useRef(false)
  useEffect(() => { const f = (e: PointerEvent) => { within.current = !!side.current?.contains(e.target as Node) }; window.addEventListener('pointerdown', f, true); return () => window.removeEventListener('pointerdown', f, true) }, [])
  useEffect(() => { if ((picked.size || face >= 0) && !within.current && side.current) side.current.scrollTop = 0 }, [picked, face])
  useEffect(() => {
    const d = window.desk
    d?.on('menu', (id: never) => run(id)); d?.on('open', (f: never) => void openFile(f)); d?.on('changed', (f: never) => onChanged(f))
    void d?.ready().then(f => (f ? openFile(f) : set({ dialog: 'new' })))
    const stop = (e: DragEvent) => e.preventDefault(), drop = (e: DragEvent) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (!f) return; /\.(pdf|ai|svg|dxf)$/i.test(f.name) ? void d?.dropped(f) : toast('Drop a PDF, AI, SVG or DXF file.', true) }
    window.addEventListener('dragover', stop); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', drop) }
  }, [])
  return (
    <div className="app">
      <header><div className="doc"><b>{name}</b>{dirty && <span>Edited</span>}{linked && <span title="Saving this file in another app updates the box here">Watching file</span>}</div>
        <nav><button onClick={() => run('new')}>New</button><button onClick={() => run('open')}>Open</button><button onClick={() => run('illustrator')}>Edit in Illustrator</button><button popoverTarget="exports" className="opens">Export</button>
          <div id="exports" popover="auto" className="menu" onClick={e => e.currentTarget.hidePopover()}>{[['3D model', ['glb', 'GLB for KeyShot, Blender, web'], ['obj', 'OBJ'], ['stl', 'STL for 3D printing']], ['Cutting file', ['dxf', 'DXF for plotters and box makers'], ['svg', 'SVG for laser cutters']], ['Paper template', ['a4', 'A4 pages at full size'], ['letter', 'US Letter pages at full size']], ['Picture', ['png', 'PNG of the 3D view']]].map(([title, ...items]) => <div key={title as string}><h3>{title}</h3>{(items as string[][]).map(([k, t]) => <button key={k} onClick={() => run(`export-${k}`)}>{t}</button>)}</div>)}</div><button className="primary" onClick={() => run('save')}>Save PDF</button></nav></header>
      {stale && <div className="banner" role="alert">Another app saved this file. Loading it drops the changes you made here.<button onClick={() => { dropDraft(); void reload() }}>Load the new version</button><button onClick={() => set({ stale: false })}>Keep mine</button></div>}
      <main ref={main} style={{ gridTemplateColumns: `44px minmax(260px, ${split}fr) 5px minmax(260px, ${1 - split}fr) 264px` }}>
        <div className="tools" role="toolbar" aria-label="Drawing tools">{TOOLS.map(([id, label, k, d]) => <button key={id} className={tool === id ? 'on' : ''} title={`${label} (${k})`} aria-label={label} aria-pressed={tool === id} onClick={() => set({ tool: id, nodes: [] })}><svg width="22" height="22"><path d={d} /></svg></button>)}</div>
        <Sheet2D />
        <div className="divider" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e => { if (!e.buttons) return; const r = main.current!.getBoundingClientRect(); setSplit(Math.min(0.8, Math.max(0.2, (e.clientX - r.left - 44) / (r.width - 44 - 264)))) }} />
        <Stage3D />
        <aside ref={side}><StylesPanel /><SelectionPanel /><BoxPanel /><PartsPanel /><CheckPanel /><StrengthPanel /><ProductionPanel /><Status /></aside>
      </main>
      {note && <div className={`toast ${note.bad ? 'bad' : ''}`} role="status">{note.text}{note.undo && <button onClick={undo}>Undo</button>}</div>}
      {dialog === 'new' && <NewDialog />}{(dialog === 'help' || dialog === 'keys' || dialog === 'guide') && <HelpDialog what={dialog} />}
      {making && <MaterialDialog />}
    </div>
  )
}

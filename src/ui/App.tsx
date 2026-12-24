import { useEffect, useMemo, useRef, useState } from 'react'
import { ITEMS } from '../core/extras'
import { SIDES, fitAdvice, foldRoom, plain, type Item } from '../core/fold'
import { ROOM, freeEdges, suggest } from '../core/grow'
import type { Patch } from '../core/layers'
import { MATERIALS, material } from '../core/materials'
import { perSheet, production } from '../core/production'
import { TEMPLATES, type Spec } from '../core/templates'
import { STYLE, bounds, dist, emptyDoc, flatten, foldAngle, isFold, segPoints, type Doc, type Kind, type Mark, type Method, type V3 } from '../core/types'
import type { Role } from '../core/interpret'
import { onChanged, openFile, reload, safeToReplace, setRole } from './files'
import { chains, faceAt, trimCuts } from '../core/sheet'
import { Sheet2D } from './Sheet2D'
import { stage } from './stage'
import { DEFAULT_SPEC, commit, corner, cover, dropDraft, editPatch, fillet, fromTemplate, get, growPanels, load, lostDraft, moveBy, offsetCopy, panelMark, patchFolds, patchSegs, pickedPatch, placePart, preview, recover, remove, resizePatch, run, saveMaterial, scaleAll, selectPatch, set, setKind, startWithBase, subscribe, toast, use, type Board, type Tool } from './store'

const KINDS: Kind[] = ['cut', 'valley', 'mountain', 'perf', 'add', 'peel']
const fix = (v: number) => String(+v.toFixed(2))

/** Number box: commits on Enter or blur, arrow keys step. */
function Num({ label, value, onChange, unit = 'mm', min = -Infinity, max = Infinity, step = 1, placeholder }: { label: string; value: number | undefined; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null), shown = text ?? (value === undefined ? '' : fix(value)), dropped = useRef(false)
  const apply = (raw: string) => { const v = parseFloat(raw.replace(',', '.')); setText(null); if (isFinite(v)) { const c = Math.min(max, Math.max(min, v)); if (c !== value) onChange(c) } }
  return (
    <label className="num"><span>{label}</span>
      <input inputMode="decimal" value={shown} placeholder={placeholder} aria-label={label} onChange={e => setText(e.target.value)} onFocus={e => e.target.select()} onBlur={e => { if (!dropped.current && text !== null) apply(e.target.value); dropped.current = false }}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() // blur commits, and gives ⌘Z back to the drawing
          if (e.key === 'Escape') { dropped.current = true; e.stopPropagation(); setText(null); e.currentTarget.blur() } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); apply(String((parseFloat(shown) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))) } }} />
      <i>{unit}</i></label>
  )
}
const Section = ({ title, children, tone }: { title: string; children: React.ReactNode; tone?: string }) => <section className={tone}><h2>{title}</h2>{children}</section>

const Line = ({ kind }: { kind: Kind }) => <svg width="30" height="8" aria-hidden><path d="M1 4H29" stroke={STYLE[kind].color} strokeWidth="1.6" strokeDasharray={{ cut: '', valley: '6 3', mountain: '8 2.5 1.5 2.5', perf: '1.6 2.4', add: '11 3', peel: '3 3' }[kind]} /></svg>

function MaterialPick({ value, onPick, all, none }: { value: string | undefined; onPick: (name: string | undefined) => void; all?: boolean; none?: string }) {
  const odd = value && !MATERIALS.some(m => m.name === value)
  return <label className="num pick"><span>Material</span><select value={value ?? ''} onChange={e => (e.target.value === '+' ? set({ onMaterial: onPick }) : onPick(e.target.value || undefined))}>
    {none && <option value="">{none}</option>}{odd && <option>{value}</option>}
    {all && <optgroup label="Sheets and extras">{MATERIALS.filter(m => m.use === 'add').map(m => <option key={m.name}>{m.name}</option>)}</optgroup>}
    <optgroup label="Board">{MATERIALS.filter(m => m.use === 'board').map(m => <option key={m.name}>{m.name}</option>)}</optgroup><option value="+">New material…</option></select></label>
}
/** One of a few options, side by side. */
function Choice<T extends string | number | undefined>({ label, value, options, onPick }: { label: string; value: T; options: [T, string][]; onPick: (v: T) => void }) {
  return <div className="choice"><span>{label}</span><div className="seg-ctl" role="group" aria-label={label}>{options.map(([v, n]) => <button key={n} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onPick(v)}>{n}</button>)}</div></div>
}
const GRAIN: [number | undefined, string][] = [[undefined, 'Not set'], [0, 'Across ↔'], [90, 'Up ↕']]
function SpecFields({ spec, onChange, insert }: { spec: Spec; onChange: (s: Spec) => void; insert?: boolean }) {
  const dim = (i: number) => (v: number) => onChange({ ...spec, block: spec.block.map((x, j) => (j === i ? v : x)) as V3 })
  return <>
    <div className="row3">{['Width', 'Depth', 'Height'].map((l, i) => <Num key={l} label={l} value={spec.block[i]} min={1} max={2000} onChange={dim(i)} />)}</div>
    <div className="row2"><Num label="Board" value={spec.board} min={0.1} max={10} step={0.1} onChange={board => onChange({ ...spec, board })} /><Num label="Clearance" value={spec.clearance} min={0} max={100} step={0.5} onChange={clearance => onChange({ ...spec, clearance })} /></div>
    <MaterialPick value={spec.material ?? 'E-flute'} onPick={n => onChange({ ...spec, material: n, board: material(n).t })} />
    {insert && <div className="row2"><Num label="Insert margin" value={spec.insert} min={0} max={200} onChange={i => onChange({ ...spec, insert: i })} /><p className="hint">0 leaves the insert out. At least board + 5 mm is used</p></div>}
  </>
}

/** Shown when free edges are picked: the fold allowance is worked out, not left to the user. */
function GrowPanel() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), sel = use(s => s.sel), edges = useMemo(() => freeEdges(doc, sheet, sel), [doc, sheet, sel]), [typed, setTyped] = useState<number>()
  useEffect(() => setTyped(undefined), [sel])
  if (!edges.length) return null
  const e = edges[0], length = typed ?? suggest(doc, sheet, e), many = edges.length > 1, takes = foldRoom(e.t)
  return <><h3>{e.onBase ? 'Fold up a wall' : 'Fold on another panel'}</h3><div className="row2"><Num label="Length from fold" value={length} min={1} onChange={setTyped} /><button onClick={() => growPanels(length)}>{e.onBase ? (many ? `Add ${edges.length} walls` : 'Add wall') : many ? `Add ${edges.length} panels` : 'Add panel'}</button></div>
    <p className="hint">{fix(length - takes)} mm of it is inside the box; the fold takes {fix(takes)} mm on this board.</p></>
}

function SelectionPanel() {
  const sel = use(s => s.sel), doc = use(s => s.doc), nodes = use(s => s.nodes), sheet = use(s => s.sheet), kind = use(s => s.kind)
  const [gap, setGap] = useState(5), [r, setR] = useState(3), [by, setBy] = useState<[number, number]>([0, 0]), [real, setReal] = useState<number>()
  const segs = doc.segs.filter(s => sel.has(s.id)), folds = segs.filter(s => isFold(s.kind) && !s.c), one = segs.length === 1 && !segs[0].c ? segs[0] : null
  const same = <T,>(v: T[]) => (new Set(v).size === 1 ? v[0] : undefined), angle = same(folds.map(s => s.angle ?? 90)), step = same(folds.map(s => s.step)), now = segs.length ? same(segs.map(s => s.kind)) : kind
  useEffect(() => setReal(undefined), [sel])
  const held = useRef<Doc | null>(null) // the drawing when the angle slider was picked up: one drag is one undo step
  const hold = () => { (document.activeElement as HTMLElement | null)?.blur(); held.current = get().doc; /* after a number still being typed has been taken in */ for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, drop) }, drop = () => { for (const e of ['pointerup', 'pointercancel']) window.removeEventListener(e, drop); const was = held.current; held.current = null; if (was && get().doc !== was) commit(get().doc, {}, was) }
  const patch = use(pickedPatch), face = use(s => s.face), tool = use(s => s.tool)
  if (tool === 'place') return <Palette />
  if (patch) return <PatchPanel patch={patch} />
  if (face >= 0 && sheet.faces[face]?.part >= 0 && !sel.size) return <PanelPanel face={face} />
  if (nodes.length) return <Section title={`${nodes.length} point${nodes.length > 1 ? 's' : ''}`}><p className="hint">Drag a point to stretch the lines attached to it, or type a distance.</p><div className="row2"><Num label="Right" value={by[0]} onChange={v => setBy([v, by[1]])} /><Num label="Up" value={by[1]} onChange={v => setBy([by[0], v])} /></div><button className="wide" onClick={() => moveBy(...by)}>Move points</button></Section>
  return (
    <Section title={segs.length ? `${segs.length} line${segs.length > 1 ? 's' : ''} selected` : 'Line style'}>
      <div className="kinds">{KINDS.map((k, i) => <button key={k} className={now === k ? 'on' : ''} onClick={() => setKind(k)} title={`${STYLE[k].hint} (${i + 1})`}><Line kind={k} />{STYLE[k].label}</button>)}</div>
      {folds.length > 0 && <>
        <div className="row2"><Num label="Fold angle" unit="°" value={angle} placeholder="mixed" min={0} max={180} step={5} onChange={a => patchFolds(s => ({ ...s, angle: a }))} /><Num label="Fold order" unit="" value={step} placeholder="auto" min={1} max={99} onChange={v => patchFolds(s => ({ ...s, step: Math.round(v) }))} /></div>
        <input type="range" min={0} max={180} step={5} value={angle ?? 90} aria-label="Fold angle" onPointerDown={hold} onChange={e => patchFolds(s => ({ ...s, angle: +e.target.value }), held.current ? preview : commit)} />
        <Choice<Method | undefined> label="Made by" value={same(folds.map(s => s.method))} options={[[undefined, 'Crease'], ['halfcut', 'Half cut'], ['vgroove', 'V groove']]} onPick={m => patchFolds(({ method: _, ...s }) => (m ? { ...s, method: m } : s))} />
        {folds.some(s => s.step !== undefined) && <button className="link" onClick={() => patchFolds(({ step: _, ...s }) => s)}>Use automatic order</button>}
      </>}
      {one && <div className="row2"><Num label="Length" value={dist(one.p, one.q)} min={0.1} step={1} onChange={l => { const k = l / dist(one.p, one.q); patchSegs(sel, s => ({ ...s, q: [s.p[0] + (s.q[0] - s.p[0]) * k, s.p[1] + (s.q[1] - s.p[1]) * k] })) }} /><Num label="True length" value={real} placeholder="rescale" min={0.1} onChange={v => { setReal(v); scaleAll(v / dist(one.p, one.q)) }} /></div>}
      {one && <p className="hint">Length changes this line. True length rescales the whole drawing, for files that were not drawn 1:1.</p>}
      <GrowPanel />
      {segs.some(s => !s.c) && <div className="row2"><Num label="Parallel copy at" value={gap} onChange={setGap} /><button onClick={() => offsetCopy(gap)}>Offset copy</button></div>}
      {corner() && <div className="row2"><Num label="Corner radius" value={r} min={0.1} onChange={setR} /><button onClick={() => fillet(r)}>Round corner</button></div>}
      {segs.length > 0 && <div className="actions"><button onClick={() => run('split')}>Split at crossings</button><button onClick={() => run('mirror-x')}>Mirror</button><button onClick={() => run('rotate')}>Rotate 90°</button></div>}
      {!segs.length && sheet.faces.length === 0 && <p className="hint">Draw a closed outline in Cut, then add folds across it. Type a number while drawing to set an exact length.</p>}
    </Section>
  )
}

function Palette() {
  const p = use(s => s.placing), item = ITEMS.find(i => i.id === p.id)!, to = (change: Partial<typeof p>) => set({ placing: { ...p, ...change } })
  return <Section title="Add or take away">
    {(['Stick on', 'Take away'] as const).map(g => <div key={g} className="palette"><h3>{g}</h3><div>{ITEMS.filter(i => i.group === g).map(i => <button key={i.id} className={i.id === p.id ? 'on' : ''} aria-pressed={i.id === p.id} title={i.hint} onClick={() => to({ id: i.id, w: i.w, h: i.h, side: i.add?.side ?? 'inside' })}>{i.name}</button>)}</div></div>)}
    <p className="hint">{item.hint && `${item.hint}. `}{item.edge ? 'Click near a cut edge.' : 'Click on a panel.'} Hold Shift to place several.</p>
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
  if (origin) { const t = TEMPLATES.find(t => t.id === origin.id)!; return <Section title={t.name}><SpecFields spec={origin.spec} insert={t.usesInsert} onChange={spec => fromTemplate(origin.id, spec, true)} />{grain}<p className="hint">The box follows these numbers. Strips, tape and other pieces you add move with their panels. Moving a board line by hand ends this.</p></Section> }
  const dim = (i: number) => (v: number) => commit({ ...doc, block: doc.block.map((x, j) => (j === i ? v : x)) as V3 }), off = (i: number) => (v: number) => commit({ ...doc, blockPos: doc.blockPos.map((x, j) => (j === i ? v : x)) as V3 })
  return (
    <Section title="Board and block">
      <MaterialPick value={doc.material} onPick={n => n && commit({ ...doc, material: n, board: material(n).t })} />
      <Num label="Board thickness" value={doc.board} min={0.1} max={10} step={0.1} onChange={board => commit({ ...doc, board })} />
      {grain}
      <div className="row3">{['Width', 'Depth', 'Height'].map((l, i) => <Num key={l} label={l} value={doc.block[i]} min={1} max={2000} onChange={dim(i)} />)}</div>
      <div className="row3">{['Shift X', 'Shift Y', 'Lift'].map((l, i) => <Num key={l} label={l} value={doc.blockPos[i]} step={0.5} onChange={off(i)} />)}</div>
    </Section>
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

const stock = (): { w: number; h: number; gap: number } => { try { return JSON.parse(localStorage.getItem('stock') ?? '') } catch { return { w: 1000, h: 700, gap: 5 } } }
function ProductionPanel() {
  const doc = use(s => s.doc), sheet = use(s => s.sheet), layers = use(s => s.plan.layers), old = use(s => s.ghost), size = use(s => s.report.size), [from, setFrom] = useState(stock)
  if (!sheet.parts.length) return null
  const p = production(doc, sheet, layers), n = perSheet(p.blank, from, from.gap, doc.grain !== undefined), used = (n * p.rows.filter(r => r.what !== 'Added').reduce((a, r) => a + r.area, 0) * 100) / (from.w * from.h)
  const put = (c: Partial<typeof from>) => { const v = { ...from, ...c }; localStorage.setItem('stock', JSON.stringify(v)); setFrom(v) }, plus = (v: number, d = 1) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(d)}`
  return <Section title="Production">
    <table className="fit"><thead><tr><th>Piece</th><th>Size, mm</th><th>Weight</th></tr></thead><tbody>{p.rows.map((r, i) => <tr key={i}><th>{r.count > 1 ? `${r.count} × ` : ''}{r.what === 'Added' ? r.material : r.what}</th><td>{r.w.toFixed(0)} × {r.h.toFixed(0)}</td><td>{r.weight.toFixed(1)} g</td></tr>)}</tbody></table>
    <p className="hint">About {p.weight.toFixed(0)} g in all. Cutting {(p.cut / 1000).toFixed(2)} m, folding {(p.fold / 1000).toFixed(2)} m.</p>
    <div className="row3"><Num label="Stock width" value={from.w} min={10} step={10} onChange={w => put({ w })} /><Num label="Height" value={from.h} min={10} step={10} onChange={h => put({ h })} /><Num label="Gap" value={from.gap} min={0} onChange={gap => put({ gap })} /></div>
    <p>{n ? `${n} per sheet in straight rows, ${(used * 100).toFixed(0)}% used` : 'The blank does not fit on this sheet'}</p>
    {old && <div className="versus"><b>Against {old.name}</b><span>Outside {size.map((v, i) => plus(v - old.size[i])).join(', ')} mm</span><span>Weight {plus(p.weight - old.weight)} g</span><button className="link" onClick={() => run('compare-off')}>Stop comparing</button></div>}
  </Section>
}

function StylesPanel() {
  const styles = use(s => s.styles), notes = use(s => s.notes)
  if (!styles.length) return null
  return <Section title="Lines in this file" tone={styles.some(s => s.unsure) ? 'warn' : ''}>
    {styles.some(s => s.unsure) && <p>Some line styles don’t follow the drawing rules. Check what each one means.</p>}
    {styles.map(s => <div className="style" key={s.key}><svg width="34" height="10"><path d="M1 5H33" stroke={s.color} strokeWidth="1.8" strokeDasharray={s.dash.map(d => d * 2).join(' ')} /></svg><span title={s.layer}>{s.count}×{s.layer && ` ${s.layer}`}</span>
      <select value={s.role} aria-label={`Meaning of ${s.color} line`} className={s.unsure ? 'unsure' : ''} onChange={e => setRole(s.key, e.target.value as Role)}>{KINDS.map(k => <option key={k} value={k}>{STYLE[k].label}</option>)}<option value="ignore">Ignore</option></select></div>)}
    {notes.map((n, i) => <p key={i} className="hint">{n}</p>)}
  </Section>
}

function CheckPanel() {
  const sheet = use(s => s.sheet), r = use(s => s.report), doc = use(s => s.doc), plan = use(s => s.plan), block = use(s => s.showBlock), origin = use(s => s.origin), { patches, hinges, stray } = plan.layers
  if (!doc.segs.length) return null
  const issues: { text: string; bad: boolean; go?: () => void; fix?: [string, () => void] }[] = []
  const name = (i: Item) => (i.patch >= 0 ? `the ${plain(patches[i.patch].material.name)}` : sheet.faces[i.face].name ?? 'a panel'), show = (a: Item, b?: Item) => () => (a.patch >= 0 ? selectPatch(patches[a.patch]) : set({ face: a.face, hover: b && b.patch < 0 ? b.face : -1, sel: new Set() })), cap = (t: string) => t[0].toUpperCase() + t.slice(1)
  const idle = sheet.idle.filter(s => !hinges.some(h => h.seg.id === s.id))
  if (sheet.loose.length) issues.push({ text: `${sheet.loose.length} cut end${sheet.loose.length > 1 ? 's' : ''} not joined to anything`, bad: !sheet.faces.length, fix: ['Close gaps', () => run('close-gaps')] })
  if (!sheet.faces.length) issues.push({ text: 'No closed panel yet, so there is nothing to fold', bad: true })
  if (idle.length) issues.push({ text: `${idle.length} fold line${idle.length > 1 ? 's do' : ' does'} not run edge to edge`, bad: true, go: () => set({ sel: new Set(idle.map(s => s.id)) }) })
  const tidy = trimCuts(doc.segs, sheet), under = doc.segs.length - tidy.filter(s => doc.segs.includes(s)).length
  if (under) issues.push({ text: `${under} cut line${under > 1 ? 's lie' : ' lies'} on a fold or on another cut. Cutting files leave the doubled part out`, bad: false, fix: ['Remove it', () => commit({ ...doc, segs: tidy })] })
  const curved = doc.segs.filter(s => isFold(s.kind) && s.c)
  if (curved.length) issues.push({ text: `${curved.length} curved fold${curved.length > 1 ? 's' : ''} kept flat. Only straight lines can fold`, bad: false, go: () => set({ sel: new Set(curved.map(s => s.id)), face: -1 }) })
  for (const t of stray) issues.push({ text: t, bad: true })
  for (const m of r.misfits) issues.push({ text: `Panels miss each other by ${m.gap.toFixed(1)} mm at this fold`, bad: true, go: () => set({ sel: new Set([sheet.hinges[m.hinge].seg.id]) }) })
  if (block && r.blockHits.length) issues.push({ text: `The block runs into ${r.blockHits.length === 1 ? name(r.blockHits[0]) : `${r.blockHits.length} things`}`, bad: true, go: show(r.blockHits[0]) })
  // A hand-drawn box: say how much to change, thickness included. A template has its own numbers for this
  if (block && !origin && sheet.parts.length === 1) for (const [k, low, high, more, axis] of [[0, r.clearance.left, r.clearance.right, 'wider', 'right'], [1, r.clearance.front, r.clearance.back, 'deeper', 'back']] as const) {
    const a = fitAdvice(low, high, ROOM)
    if (a && 'grow' in a) issues.push({ text: `Make the base, and any panel that covers it, ${fix(a.grow)} mm ${more} for ${ROOM} mm on each side`, bad: false })
    else if (a) issues.push({ text: `There is room if the block moves ${fix(Math.abs(a.shift))} mm to the ${a.shift > 0 ? axis : k ? 'front' : 'left'}`, bad: false, fix: ['Move it', () => commit({ ...doc, blockPos: doc.blockPos.map((v, i) => (i === k ? v + a.shift : v)) as V3 })] })
  }
  for (const p of r.stiff) issues.push({ text: `${cap(name({ face: -1, patch: p }))} is ${fix(patches[p].t)} mm thick and lies across a fold. Split it at the fold`, bad: true, go: show({ face: -1, patch: p }) })
  for (const c of r.clashes.slice(0, 8)) issues.push(c.depth <= c.t * 1.1
    ? { text: `${cap(name(c.a))} and ${name(c.b)} share one plane. Move a fold by ${fix(c.t)} mm so they stack`, bad: false, go: show(c.a, c.b) }
    : { text: `${cap(name(c.a))} and ${name(c.b)} cut through each other by ${c.depth.toFixed(1)} mm`, bad: true, go: show(c.a, c.b) })
  if (r.clashes.length > 8) issues.push({ text: `${r.clashes.length - 8} more overlaps`, bad: false })
  sheet.parts.forEach((p, i) => {
    if (p.grain === undefined) return
    const a = (p.grain * Math.PI) / 180, bad = plan.joints.filter(j => j.hinge >= 0 && j.angle && sheet.faces[j.parent].part === i && !j.method).filter(j => { const c = Math.abs(((j.v[0] - j.u[0]) * Math.cos(a) + (j.v[1] - j.u[1]) * Math.sin(a)) / dist(j.u, j.v)); return p.material.flute ? c > 0.97 : c < 0.25 && p.t >= 0.6 })
    if (bad.length) issues.push({ text: p.material.flute ? `${bad.length} fold${bad.length > 1 ? 's run' : ' runs'} along the flutes, where creases tend to wander` : `${bad.length} fold${bad.length > 1 ? 's run' : ' runs'} across the grain, where thick board may crack`, bad: false, go: () => set({ sel: new Set(bad.map(j => sheet.hinges[j.hinge].seg.id)), face: -1 }) })
  })
  return <Section title="Check">
    {sheet.parts.length > 0 && <>
      {block && <table className="fit"><thead><tr><th>Side</th><th>Space</th><th>Wall</th></tr></thead><tbody>{SIDES.map(side => { const v = r.clearance[side], w = r.wall[side]; return <tr key={side}><th>{side}</th><td className={v !== null && v < -0.01 ? 'bad' : ''}>{v === null ? 'open' : `${(Math.abs(v) < 0.05 ? 0 : v).toFixed(1)} mm`}</td><td>{w.t ? `${w.layers} layer${w.layers === 1 ? '' : 's'}, ${fix(w.t)}` : 'none'}</td></tr> })}</tbody></table>}
      <p className="hint">Outside {r.size.map(v => (Math.round(v * 100) / 100).toFixed(1)).join(' × ')} mm. {sheet.faces.filter(f => f.part >= 0).length} panels, {new Set([...sheet.hinges.map(h => h.seg), ...hinges.map(h => h.seg)].filter(foldAngle).map(s => s.id)).size} folds.</p>
    </>}
    {issues.map((i, k) => <div key={k} className={`issue ${i.bad ? 'bad' : ''}`}>{i.go ? <button className="link" onClick={i.go}>{i.text}</button> : <span>{i.text}</span>}{i.fix && <button onClick={i.fix[1]}>{i.fix[0]}</button>}</div>)}
    {issues.length === +!!curved.length + +!!under && <p className="ok">Folds cleanly, nothing collides</p>}
  </Section>
}

const TOOLS: [Tool, string, string, string][] = [
  ['select', 'Select', 'V', 'M5 3l12 9-5.5 1L9 18.500z'], ['stretch', 'Stretch points', 'S', 'M3 6h6v10H3zM12 11h7m-3-3 3 3-3 3'], ['line', 'Line', 'L', 'M4 18 18 4'], ['rect', 'Rectangle', 'R', 'M4 6h14v10H4z'], ['circle', 'Circle', 'C', 'M11 4a7 7 0 1 0 .01 0z'],
  ['place', 'Add or take away', 'A', 'M11 4v14M4 11h14'],
  ['measure', 'Measure', 'M', 'M2 14 14 2l6 6L8 20zM6 10l2 2m1-5 3 3m0-6 2 2'], ['base', 'Mark the base panel', 'B', 'M3 17h16M6 13V6h10v7z'], ['glue', 'Mark a glue flap', 'G', 'M4 5h14v12H4zM4 11l6-6M4 17 16 5M10 17l8-8'],
]

function Stage3D() {
  const host = useRef<HTMLDivElement>(null), t = use(s => s.t), playing = use(s => s.playing), plan = use(s => s.plan), parts = use(s => s.sheet.parts.length), colour = use(s => s.colour), xray = use(s => s.xray), block = use(s => s.showBlock)
  useEffect(() => {
    const off = stage.mount(host.current!); stage.update(get()); stage.onPick = (on, h) => { const s = get(), f = on?.face ?? -1; if (h) { if (f !== s.hover) set({ hover: f }) } else if (on && on.patch >= 0) selectPatch(s.plan.layers.patches[on.patch]); else set({ face: f, sel: new Set(), nodes: [], ...(s.tool === 'place' && { tool: 'select' }) }) }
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
      <div ref={host} className="canvas" data-testid="stage" />
      <div className="stage-top">
        <div className="seg-ctl">{views.map(([n, d]) => <button key={n} onClick={() => stage.frame(d)}>{n}</button>)}</div>
        <div className="seg-ctl"><button className={block ? 'on' : ''} aria-pressed={block} onClick={() => set({ showBlock: !block })}>Block</button><button className={xray ? 'on' : ''} aria-pressed={xray} onClick={() => set({ xray: !xray })}>X-ray</button></div>
        <div className="swatches">{(['kraft', 'white', 'grey', 'black'] as Board[]).map(c => <button key={c} className={`${c} ${colour === c ? 'on' : ''}`} title={`${c[0].toUpperCase()}${c.slice(1)} board`} aria-label={`${c} board`} onClick={() => set({ colour: c })} />)}</div>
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
function NewDialog() {
  const saved = useMemo((): { id: string; spec: Spec } => { try { return JSON.parse(localStorage.getItem('spec') ?? '') } catch { return { id: 'mailer', spec: DEFAULT_SPEC } } }, [])
  const [id, setId] = useState(saved.id), [spec, setSpec] = useState(saved.spec), first = !get().doc.segs.length, ref = useRef<HTMLDialogElement>(null), draft = useMemo(() => (first ? lostDraft() : null), [first])
  useEffect(() => { ref.current?.showModal() }, [])
  const go = async (f: () => void) => { if (await safeToReplace()) f() }
  const make = () => go(() => { fromTemplate(id, spec); void window.desk?.watch(null) })
  return (
    <dialog ref={ref} className="new" onCancel={() => set({ dialog: null })} aria-label="New box">
      <div className="left"><h1>What goes in the box?</h1><p>Measure the product as a plain block, lying flat.</p>
        <SpecFields spec={spec} onChange={setSpec} insert={TEMPLATES.find(t => t.id === id)?.usesInsert} />
        <div className="grow" />
        {draft && <button className="wide" onClick={recover}>Recover “{draft.name}”</button>}
        <button className="wide" onClick={() => { set({ dialog: null }); run('open') }}>Open a PDF, AI, SVG or DXF…</button>
        <button className="wide" onClick={() => go(() => { startWithBase(spec); void window.desk?.watch(null) })}>Draw from a base panel</button>
        <button className="wide" onClick={() => go(() => { load({ ...emptyDoc(), block: spec.block, board: spec.board, material: spec.material ?? 'E-flute' }, { name: 'Untitled box', tool: 'line' }); void window.desk?.watch(null) })}>Blank sheet</button></div>
      <div className="right"><div className="cards">{TEMPLATES.map(t => <button key={t.id} className={id === t.id ? 'on' : ''} aria-pressed={id === t.id} onClick={() => setId(t.id)} onDoubleClick={make}><Thumb id={t.id} spec={spec} /><b>{t.name}</b><span>{t.note}</span></button>)}</div>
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
  const [split, setSplit] = useState(0.52), main = useRef<HTMLElement>(null)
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
          <div id="exports" popover="auto" className="menu" onClick={e => e.currentTarget.hidePopover()}>{[['3D model', ['glb', 'GLB for KeyShot, Blender, web'], ['obj', 'OBJ'], ['stl', 'STL for 3D printing']], ['Cutting file', ['dxf', 'DXF for plotters and box makers'], ['svg', 'SVG for laser cutters']]].map(([title, ...items]) => <div key={title as string}><h3>{title}</h3>{(items as string[][]).map(([k, t]) => <button key={k} onClick={() => run(`export-${k}`)}>{t}</button>)}</div>)}</div><button className="primary" onClick={() => run('save')}>Save PDF</button></nav></header>
      {stale && <div className="banner" role="alert">This file changed on disk while you were editing.<button onClick={() => { dropDraft(); void reload() }}>Load the new version</button><button onClick={() => set({ stale: false })}>Keep mine</button></div>}
      <main ref={main} style={{ gridTemplateColumns: `44px minmax(260px, ${split}fr) 5px minmax(260px, ${1 - split}fr) 264px` }}>
        <div className="tools" role="toolbar" aria-label="Drawing tools">{TOOLS.map(([id, label, k, d]) => <button key={id} className={tool === id ? 'on' : ''} title={`${label} (${k})`} aria-label={label} aria-pressed={tool === id} onClick={() => set({ tool: id, nodes: [] })}><svg width="22" height="22"><path d={d} /></svg></button>)}</div>
        <Sheet2D />
        <div className="divider" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e => { if (!e.buttons) return; const r = main.current!.getBoundingClientRect(); setSplit(Math.min(0.8, Math.max(0.2, (e.clientX - r.left - 44) / (r.width - 44 - 264)))) }} />
        <Stage3D />
        <aside><StylesPanel /><SelectionPanel /><BoxPanel /><PartsPanel /><CheckPanel /><ProductionPanel /></aside>
      </main>
      {note && <div className={`toast ${note.bad ? 'bad' : ''}`} role="status">{note.text}</div>}
      {dialog === 'new' && <NewDialog />}
      {making && <MaterialDialog />}
    </div>
  )
}

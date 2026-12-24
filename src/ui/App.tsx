import { useEffect, useMemo, useRef, useState } from 'react'
import { SIDES } from '../core/fold'
import { chains } from '../core/pdf-write'
import { TEMPLATES, type Spec } from '../core/templates'
import { STYLE, bounds, dist, emptyDoc, flatten, isFold, segPoints, type Kind, type V3 } from '../core/types'
import type { Role } from '../core/interpret'
import { onChanged, openFile, reload, safeToReplace, setRole } from './files'
import { Sheet2D } from './Sheet2D'
import { stage } from './stage'
import { DEFAULT_SPEC, commit, corner, dropDraft, fillet, fromTemplate, get, load, lostDraft, moveBy, patchSegs, placePart, run, scaleAll, set, setKind, subscribe, toast, use, type Board, type Tool } from './store'

const KINDS: Kind[] = ['cut', 'valley', 'mountain', 'perf']
const fix = (v: number) => String(+v.toFixed(2))

/** Number box: commits on Enter or blur, arrow keys step. */
function Num({ label, value, onChange, unit = 'mm', min = -Infinity, max = Infinity, step = 1, placeholder }: { label: string; value: number | undefined; onChange: (v: number) => void; unit?: string; min?: number; max?: number; step?: number; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null), shown = text ?? (value === undefined ? '' : fix(value))
  const apply = (raw: string) => { const v = parseFloat(raw.replace(',', '.')); setText(null); if (isFinite(v)) { const c = Math.min(max, Math.max(min, v)); if (c !== value) onChange(c) } }
  return (
    <label className="num"><span>{label}</span>
      <input inputMode="decimal" value={shown} placeholder={placeholder} aria-label={label} onChange={e => setText(e.target.value)} onFocus={e => e.target.select()} onBlur={e => text !== null && apply(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() // blur commits, and gives ⌘Z back to the drawing
          if (e.key === 'Escape') { setText(null); e.currentTarget.blur() } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); apply(String((parseFloat(shown) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))) } }} />
      <i>{unit}</i></label>
  )
}
const Section = ({ title, children, tone }: { title: string; children: React.ReactNode; tone?: string }) => <section className={tone}><h2>{title}</h2>{children}</section>

const Line = ({ kind }: { kind: Kind }) => <svg width="30" height="8" aria-hidden><path d="M1 4H29" stroke={STYLE[kind].color} strokeWidth="1.6" strokeDasharray={{ cut: '', valley: '6 3', mountain: '8 2.5 1.5 2.5', perf: '1.6 2.4' }[kind]} /></svg>

const BOARDS = [[0.4, 'Folding carton'], [1.5, 'E-flute'], [2, 'Greyboard'], [3, 'B-flute']] as const
function SpecFields({ spec, onChange, insert }: { spec: Spec; onChange: (s: Spec) => void; insert?: boolean }) {
  const dim = (i: number) => (v: number) => onChange({ ...spec, block: spec.block.map((x, j) => (j === i ? v : x)) as V3 })
  return <>
    <div className="row3">{['Width', 'Depth', 'Height'].map((l, i) => <Num key={l} label={l} value={spec.block[i]} min={1} max={2000} onChange={dim(i)} />)}</div>
    <div className="row2"><Num label="Board" value={spec.board} min={0.1} max={10} step={0.1} onChange={board => onChange({ ...spec, board })} /><Num label="Clearance" value={spec.clearance} min={0} max={100} step={0.5} onChange={clearance => onChange({ ...spec, clearance })} /></div>
    <div className="chips">{BOARDS.map(([t, n]) => <button key={n} className={spec.board === t ? 'on' : ''} onClick={() => onChange({ ...spec, board: t })}>{n} {t}</button>)}</div>
    {insert && <div className="row2"><Num label="Insert margin" value={spec.insert} min={0} max={200} onChange={i => onChange({ ...spec, insert: i })} /><p className="hint">0 leaves the insert out</p></div>}
  </>
}

function SelectionPanel() {
  const sel = use(s => s.sel), doc = use(s => s.doc), nodes = use(s => s.nodes), sheet = use(s => s.sheet), kind = use(s => s.kind)
  const [r, setR] = useState(3), [by, setBy] = useState<[number, number]>([0, 0]), [real, setReal] = useState<number>()
  const segs = doc.segs.filter(s => sel.has(s.id)), folds = segs.filter(s => isFold(s.kind)), one = segs.length === 1 && !segs[0].c ? segs[0] : null
  const same = <T,>(v: T[]) => (new Set(v).size === 1 ? v[0] : undefined), angle = same(folds.map(s => s.angle ?? 90)), step = same(folds.map(s => s.step)), now = segs.length ? same(segs.map(s => s.kind)) : kind
  useEffect(() => setReal(undefined), [sel])
  if (nodes.length) return <Section title={`${nodes.length} point${nodes.length > 1 ? 's' : ''}`}><p className="hint">Drag a point to stretch the lines attached to it, or type a distance.</p><div className="row2"><Num label="Right" value={by[0]} onChange={v => setBy([v, by[1]])} /><Num label="Up" value={by[1]} onChange={v => setBy([by[0], v])} /></div><button className="wide" onClick={() => moveBy(...by)}>Move points</button></Section>
  return (
    <Section title={segs.length ? `${segs.length} line${segs.length > 1 ? 's' : ''} selected` : 'Line style'}>
      <div className="kinds">{KINDS.map((k, i) => <button key={k} className={now === k ? 'on' : ''} onClick={() => setKind(k)} title={`${STYLE[k].hint} (${i + 1})`}><Line kind={k} />{STYLE[k].label}</button>)}</div>
      {folds.length > 0 && <>
        <div className="row2"><Num label="Fold angle" unit="°" value={angle} placeholder="mixed" min={0} max={180} step={5} onChange={a => patchSegs(sel, s => (isFold(s.kind) ? { ...s, angle: a } : s))} /><Num label="Fold order" unit="" value={step} placeholder="auto" min={1} max={99} onChange={v => patchSegs(sel, s => (isFold(s.kind) ? { ...s, step: Math.round(v) } : s))} /></div>
        <input type="range" min={0} max={180} step={5} value={angle ?? 90} aria-label="Fold angle" onChange={e => patchSegs(sel, s => (isFold(s.kind) ? { ...s, angle: +e.target.value } : s))} />
        {folds.some(s => s.step !== undefined) && <button className="link" onClick={() => patchSegs(sel, ({ step: _, ...s }) => s)}>Use automatic order</button>}
      </>}
      {one && <div className="row2"><Num label="Length" value={dist(one.p, one.q)} min={0.1} step={1} onChange={l => { const k = l / dist(one.p, one.q); patchSegs(sel, s => ({ ...s, q: [s.p[0] + (s.q[0] - s.p[0]) * k, s.p[1] + (s.q[1] - s.p[1]) * k] })) }} /><Num label="True length" value={real} placeholder="rescale" min={0.1} onChange={v => { setReal(v); scaleAll(v / dist(one.p, one.q)) }} /></div>}
      {one && <p className="hint">Length changes this line. True length rescales the whole drawing, for files that were not drawn 1:1.</p>}
      {corner() && <div className="row2"><Num label="Corner radius" value={r} min={0.1} onChange={setR} /><button onClick={() => fillet(r)}>Round corner</button></div>}
      {segs.length > 0 && <div className="actions"><button onClick={() => run('split')}>Split at crossings</button><button onClick={() => run('mirror-x')}>Mirror</button><button onClick={() => run('rotate')}>Rotate 90°</button></div>}
      {!segs.length && sheet.faces.length === 0 && <p className="hint">Draw a closed outline in Cut, then add folds across it. Type a number while drawing to set an exact length.</p>}
    </Section>
  )
}

function BoxPanel() {
  const origin = use(s => s.origin), doc = use(s => s.doc)
  if (origin) { const t = TEMPLATES.find(t => t.id === origin.id)!; return <Section title={t.name}><SpecFields spec={origin.spec} insert={t.usesInsert} onChange={spec => fromTemplate(origin.id, spec, true)} /><p className="hint">The dieline follows these numbers until you edit a line by hand.</p></Section> }
  const dim = (i: number) => (v: number) => commit({ ...doc, block: doc.block.map((x, j) => (j === i ? v : x)) as V3 }), off = (i: number) => (v: number) => commit({ ...doc, blockPos: doc.blockPos.map((x, j) => (j === i ? v : x)) as V3 })
  return (
    <Section title="Board and block">
      <Num label="Board thickness" value={doc.board} min={0.1} max={10} step={0.1} onChange={board => commit({ ...doc, board })} />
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
  const sheet = use(s => s.sheet), r = use(s => s.report), doc = use(s => s.doc), plan = use(s => s.plan), block = use(s => s.showBlock)
  if (!doc.segs.length) return null
  const issues: { text: string; bad: boolean; go?: () => void; fix?: [string, () => void] }[] = [], t = doc.board
  if (sheet.loose.length) issues.push({ text: `${sheet.loose.length} cut end${sheet.loose.length > 1 ? 's' : ''} not joined to anything`, bad: !sheet.faces.length, fix: ['Close gaps', () => run('close-gaps')] })
  if (!sheet.faces.length) issues.push({ text: 'No closed panel yet, so there is nothing to fold', bad: true })
  if (sheet.idle.length) issues.push({ text: `${sheet.idle.length} fold line${sheet.idle.length > 1 ? 's do' : ' does'} not run edge to edge`, bad: true, go: () => set({ sel: new Set(sheet.idle.map(s => s.id)) }) })
  for (const m of r.misfits) issues.push({ text: `Panels miss each other by ${m.gap.toFixed(1)} mm at this fold`, bad: true, go: () => set({ sel: new Set([sheet.hinges[m.hinge].seg.id]) }) })
  if (block && r.blockHits.length) issues.push({ text: `The block runs into ${r.blockHits.length} panel${r.blockHits.length > 1 ? 's' : ''}`, bad: true, go: () => set({ face: r.blockHits[0] }) })
  for (const c of r.clashes.slice(0, 8)) issues.push(c.depth <= t * 1.1
    ? { text: `Two panels share one plane. Move a fold by ${fix(t)} mm so they stack`, bad: false, go: () => set({ face: c.a, hover: c.b }) }
    : { text: `Two panels cut through each other by ${c.depth.toFixed(1)} mm`, bad: true, go: () => set({ face: c.a, hover: c.b }) })
  if (r.clashes.length > 8) issues.push({ text: `${r.clashes.length - 8} more overlaps`, bad: false })
  return <Section title="Check">
    {sheet.parts.length > 0 && <>
      {block && <table className="fit"><caption>Space around the block</caption><tbody>{[0, 2, 4].map(i => <tr key={i}>{[i, i + 1].map(j => { const v = r.clearance[SIDES[j]]; return [<th key={j}>{SIDES[j]}</th>, <td key={`${j}v`} className={v !== null && v < -0.01 ? 'bad' : ''}>{v === null ? 'open' : `${v.toFixed(1)} mm`}</td>] })}</tr>)}</tbody></table>}
      <p className="hint">Outside {r.size.map(v => (Math.round(v * 100) / 100).toFixed(1)).join(' × ')} mm. {sheet.faces.filter(f => f.part >= 0).length} panels, {plan.joints.filter(j => j.angle).length} folds.</p>
    </>}
    {issues.map((i, k) => <div key={k} className={`issue ${i.bad ? 'bad' : ''}`}>{i.go ? <button className="link" onClick={i.go}>{i.text}</button> : <span>{i.text}</span>}{i.fix && <button onClick={i.fix[1]}>{i.fix[0]}</button>}</div>)}
    {!issues.length && <p className="ok">Folds cleanly, nothing collides</p>}
  </Section>
}

const TOOLS: [Tool, string, string, string][] = [
  ['select', 'Select', 'V', 'M5 3l12 9-5.5 1L9 18.500z'], ['stretch', 'Stretch points', 'S', 'M3 6h6v10H3zM12 11h7m-3-3 3 3-3 3'], ['line', 'Line', 'L', 'M4 18 18 4'], ['rect', 'Rectangle', 'R', 'M4 6h14v10H4z'], ['circle', 'Circle', 'C', 'M11 4a7 7 0 1 0 .01 0z'],
  ['measure', 'Measure', 'M', 'M2 14 14 2l6 6L8 20zM6 10l2 2m1-5 3 3m0-6 2 2'], ['base', 'Mark the base panel', 'B', 'M3 17h16M6 13V6h10v7z'], ['glue', 'Mark a glue flap', 'G', 'M4 5h14v12H4zM4 11l6-6M4 17 16 5M10 17l8-8'],
]

function Stage3D() {
  const host = useRef<HTMLDivElement>(null), t = use(s => s.t), playing = use(s => s.playing), plan = use(s => s.plan), parts = use(s => s.sheet.parts.length), colour = use(s => s.colour), xray = use(s => s.xray), block = use(s => s.showBlock)
  useEffect(() => {
    const off = stage.mount(host.current!); stage.update(get()); stage.onPick = (f, h) => { const s = get(); if (h) { if (f !== s.hover) set({ hover: f }) } else set({ face: f, sel: new Set() }) }
    const un = subscribe(() => stage.update(get()))
    return () => { un(); off() }
  }, [])
  useEffect(() => {
    if (!playing) return
    const dir = get().t >= 0.999 ? -1 : 1, rate = 1 / (900 * Math.max(1, get().plan.stages))
    let last = performance.now(), id = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, get().t + dir * (now - last) * rate)); last = now
      set({ t, playing: t > 0 && t < 1 }); if (t > 0 && t < 1) id = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(id)
  }, [playing])
  const views: [string, [number, number, number]][] = [['Corner', [0.5, -0.8, 0.65]], ['Top', [0, -0.001, 1]], ['Front', [0, -1, 0.02]], ['Side', [1, 0, 0.02]]]
  const done = t * plan.stages, name = !plan.stages ? '' : t === 0 ? 'Flat' : t === 1 ? 'Finished' : done <= plan.steps.length ? `Fold ${Math.min(plan.steps.length, Math.floor(done) + 1)} of ${plan.steps.length}` : 'Assembling'
  return (
    <div className="stage">
      <div ref={host} className="canvas" data-testid="stage" />
      <div className="stage-top">
        <div className="seg-ctl">{views.map(([n, d]) => <button key={n} onClick={() => stage.frame(d)}>{n}</button>)}</div>
        <div className="seg-ctl"><button className={block ? 'on' : ''} aria-pressed={block} onClick={() => set({ showBlock: !block })}>Block</button><button className={xray ? 'on' : ''} aria-pressed={xray} onClick={() => set({ xray: !xray })}>X-ray</button></div>
        <div className="swatches">{(['kraft', 'white', 'grey', 'black'] as Board[]).map(c => <button key={c} className={`${c} ${colour === c ? 'on' : ''}`} title={`${c[0].toUpperCase()}${c.slice(1)} board`} aria-label={`${c} board`} onClick={() => set({ colour: c })} />)}</div>
      </div>
      {!parts && <p className="empty">The folded box appears here once the outline is closed.</p>}
      {parts > 0 && plan.stages > 0 && <div className="timeline">
        <button className="play" onClick={() => run('play')} aria-label={playing ? 'Pause' : t >= 1 ? 'Unfold' : 'Fold'} title="Fold or unfold (⌘↩)"><svg width="14" height="14"><path d={playing ? 'M3 1v12M11 1v12' : 'M2 1l11 6-11 6z'} fill="currentColor" stroke="currentColor" strokeWidth={playing ? 3 : 0} /></svg></button>
        <div className="track"><input type="range" min={0} max={1} step={0.001} value={t} aria-label="Fold position" onChange={e => set({ t: +e.target.value, playing: false })} />{Array.from({ length: plan.stages - 1 }, (_, i) => <i key={i} style={{ left: `calc(7px + (100% - 14px) * ${(i + 1) / plan.stages})` }} />)}</div>
        <output>{name}</output>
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
        {draft && <button className="wide" onClick={() => { const { doc, name, foreign } = draft; load(doc, { name, foreign, dirty: true }) }}>Recover “{draft.name}”</button>}
        <button className="wide" onClick={() => { set({ dialog: null }); run('open') }}>Open a PDF, AI or SVG…</button>
        <button className="wide" onClick={() => go(() => { load({ ...emptyDoc(), block: spec.block, board: spec.board }, { name: 'Untitled box', tool: 'line' }); void window.desk?.watch(null) })}>Blank sheet</button></div>
      <div className="right"><div className="cards">{TEMPLATES.map(t => <button key={t.id} className={id === t.id ? 'on' : ''} aria-pressed={id === t.id} onClick={() => setId(t.id)} onDoubleClick={make}><Thumb id={t.id} spec={spec} /><b>{t.name}</b><span>{t.note}</span></button>)}</div>
        <footer>{!first && <button onClick={() => set({ dialog: null })}>Cancel</button>}<button className="primary" onClick={make}>Create box</button></footer></div>
    </dialog>
  )
}

export function App() {
  const dialog = use(s => s.dialog), tool = use(s => s.tool), name = use(s => s.name), dirty = use(s => s.dirty), stale = use(s => s.stale), note = use(s => s.toast), linked = use(s => !!s.file && !s.dirty)
  const [split, setSplit] = useState(0.52), main = useRef<HTMLElement>(null)
  useEffect(() => {
    const d = window.desk
    d?.on('menu', (id: never) => run(id)); d?.on('open', (f: never) => void openFile(f)); d?.on('changed', (f: never) => onChanged(f))
    void d?.ready().then(f => (f ? openFile(f) : set({ dialog: 'new' })))
    const stop = (e: DragEvent) => e.preventDefault(), drop = (e: DragEvent) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (!f) return; /\.(pdf|ai|svg)$/i.test(f.name) ? void d?.dropped(f) : toast('Drop a PDF, AI or SVG file.', true) }
    window.addEventListener('dragover', stop); window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', stop); window.removeEventListener('drop', drop) }
  }, [])
  return (
    <div className="app">
      <header><div className="doc"><b>{name}</b>{dirty && <span>Edited</span>}{linked && <span title="Saving this file in another app updates the box here">Watching file</span>}</div>
        <nav><button onClick={() => run('new')}>New</button><button onClick={() => run('open')}>Open</button><button onClick={() => run('illustrator')}>Edit in Illustrator</button><button onClick={() => run('export-glb')}>Export 3D</button><button className="primary" onClick={() => run('save')}>Save PDF</button></nav></header>
      {stale && <div className="banner" role="alert">This file changed on disk while you were editing.<button onClick={() => { dropDraft(); void reload() }}>Load the new version</button><button onClick={() => set({ stale: false })}>Keep mine</button></div>}
      <main ref={main} style={{ gridTemplateColumns: `44px minmax(260px, ${split}fr) 5px minmax(260px, ${1 - split}fr) 264px` }}>
        <div className="tools" role="toolbar" aria-label="Drawing tools">{TOOLS.map(([id, label, k, d]) => <button key={id} className={tool === id ? 'on' : ''} title={`${label} (${k})`} aria-label={label} aria-pressed={tool === id} onClick={() => set({ tool: id, nodes: [] })}><svg width="22" height="22"><path d={d} /></svg></button>)}</div>
        <Sheet2D />
        <div className="divider" onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e => { if (!e.buttons) return; const r = main.current!.getBoundingClientRect(); setSplit(Math.min(0.8, Math.max(0.2, (e.clientX - r.left - 44) / (r.width - 44 - 264)))) }} />
        <Stage3D />
        <aside><StylesPanel /><SelectionPanel /><BoxPanel /><PartsPanel /><CheckPanel /></aside>
      </main>
      {note && <div className={`toast ${note.bad ? 'bad' : ''}`} role="status">{note.text}</div>}
      {dialog === 'new' && <NewDialog />}
    </div>
  )
}

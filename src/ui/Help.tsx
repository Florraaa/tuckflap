import { useEffect, useRef, type ReactNode } from 'react'
import { STYLE, type Kind } from '../core/types'
import { pieceFolds } from '../core/production'
import { get, isMac, set, use } from './store'

export const Line = ({ kind }: { kind: Kind }) => <svg width="30" height="8" aria-hidden><path d="M1 4H29" stroke={STYLE[kind].color} strokeWidth="1.6" strokeDasharray={{ cut: '', valley: '6 3', mountain: '8 2.5 1.5 2.5', perf: '1.6 2.4', add: '11 3', peel: '3 3' }[kind]} /></svg>

const LINES: [Kind, string][] = [['cut', 'Solid black. Outline, slots and windows'], ['valley', 'Dashed blue. The panel folds up, towards you'], ['mountain', 'Dash-dot red. The panel folds down, away from you'], ['perf', 'Dotted green. Stays flat until it is torn'], ['add', 'Long-dash orange. Outline of something stuck on'], ['peel', 'Short-dash magenta. Outline of a layer stripped off']]
const LABELS: [string, string][] = [['BASE', 'in the panel that stays on the table'], ['120° #2', 'on a fold: its angle, and the step it happens at'], ['GLUE', 'in a glue flap'], ['NAME Lid', 'in a panel, to name it'], ['BOARD 1.5 mm E-flute', 'outside the drawing'], ['BLOCK 100 x 80 x 30 mm', 'the product: width, depth, height']]
const MOD = isMac ? 'Cmd' : 'Ctrl', ALT = isMac ? 'Option' : 'Alt', ENTER = isMac ? 'Return' : 'Enter'
const KEYS: [string, string][] = [['V', 'Select'], ['S', 'Stretch points'], ['L, R, C', 'Line, rectangle, circle'], ['A', 'Add or take away'], ['M', 'Measure'], ['B, G', 'Mark the base panel, mark a glue flap'], ['1 to 6', 'Line kinds, in the order of the list'], ['Arrows', `Move 1 mm. Shift 10, ${ALT} 0.1`], ['Shift', 'Keep straight, or add to the selection'], [`${ALT} + drag`, 'Drag a copy'], [`${MOD} + drag`, 'Pull one line off its neighbours'], ['Double-click', 'Select every line joined to this one'], ['Space + drag', 'Move the view'], [`Pinch, ${MOD} + scroll`, 'Zoom'], [`${MOD} + ${ENTER}`, 'Fold or unfold']]
const Table = ({ rows }: { rows: [ReactNode, string][] }) => <table className="help"><tbody>{rows.map(([a, b], i) => <tr key={i}><th>{a}</th><td>{b}</td></tr>)}</tbody></table>

/** What a cutter has to do with each layer that is really in the file. */
function Guide() {
  const doc = use(s => s.doc), layers = use(s => s.plan.layers), sheet = get().sheet, loose = pieceFolds(sheet, layers), folds = doc.segs.filter(s => (s.kind === 'valley' || s.kind === 'mountain') && !loose.has(s.id)), has = (k: Kind) => doc.segs.some(s => s.kind === k)
  const rows: [ReactNode, string][] = [[<><Line kind="cut" /> CUT</>, 'Cut through']]
  if (has('perf')) rows.push([<><Line kind="perf" /> PERF</>, 'Cut as a dotted line, not all the way along'])
  if (folds.some(s => !s.method)) rows.push([<><Line kind="valley" /> CREASE</>, 'Score or crease only. Do not cut through'])
  if (folds.some(s => s.method === 'halfcut')) rows.push([<>HALFCUT</>, 'Cut half way, from the outside'])
  if (folds.some(s => s.method === 'vgroove')) rows.push([<>VGROOVE</>, 'V-shaped groove, from the inside'])
  if (has('peel')) rows.push([<><Line kind="peel" /> PEEL</>, 'Cut half way, then strip the layer by hand'])
  if (has('add')) rows.push([<><Line kind="add" /> PLACEMENT</>, 'Do not cut. Shows where pieces are stuck on'], [<>EXTRA</>, 'The stuck-on pieces, each from its own material'])
  rows.push([<>NOTES</>, 'Switch this layer off'])
  return <><h1>Before you cut</h1><p>Cutting software often treats every line as a cut. Set each layer by hand:</p><Table rows={rows} /><p>The drawing shows the <b>inside</b> of the box, so lay the good or printed side of the board face down. Try one fold on a scrap first.</p></>
}

export function HelpDialog({ what }: { what: 'help' | 'keys' | 'guide' }) {
  const ref = useRef<HTMLDialogElement>(null), close = () => set({ dialog: null })
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className="material helper" aria-label="Help" onCancel={close}>
    {what === 'guide' ? <Guide /> : what === 'keys' ? <><h1>Keyboard shortcuts</h1><Table rows={KEYS} /></> : <><h1>Draw a box in Illustrator</h1><p>Draw at full size, with the inside of the box facing you. Use strokes, not fills. Close every outline, and run folds from edge to edge.</p>
      <Table rows={LINES.map(([k, t]) => [<><Line kind={k} /> {STYLE[k].label}</>, t])} /><h3>Text the app understands</h3><Table rows={LABELS} /><p>Any other text is ignored. Save there, and the box here updates.</p></>}
    <footer><button className="primary" onClick={close}>Done</button></footer></dialog>
}

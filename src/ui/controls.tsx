import { useRef, useState } from 'react'
import { MATERIALS } from '../core/materials'
import { formatNumber as fix, readLength } from '../core/units'
import { set, toast } from './store'

interface NumProps {
  label: string
  value: number | undefined
  onChange: (v: number) => void
  onEnter?: (v: number) => void
  unit?: string
  min?: number
  max?: number
  step?: number
  placeholder?: string
  title?: string
}

export function Num({ label, value, onChange, unit = 'mm', min = -Infinity, max = Infinity, step = 1, placeholder, title, onEnter }: NumProps) {
  const [text, setText] = useState<string | null>(null)
  const shown = text ?? (value === undefined ? '' : fix(value))
  const dropped = useRef(false)

  function apply(raw: string) {
    const v = readLength(raw, unit)
    setText(null)
    if (v === null) {
      if (raw.trim()) toast(`“${raw.trim()}” is not a ${unit === 'mm' ? 'length' : 'number'}. Try 42, 4.2 cm or 1 5/8 in.`, true)
      return
    }
    const clamped = +Math.min(max, Math.max(min, v)).toFixed(3)
    if (clamped !== +v.toFixed(3)) toast(`The ${clamped < v ? 'largest' : 'smallest'} is ${fix(clamped)}${unit && ` ${unit}`}.`)
    if (clamped !== value) onChange(clamped)
  }

  return (
    <label className="num" title={title}>
      <span>{label}</span>
      <input inputMode="decimal" value={shown} placeholder={placeholder} aria-label={label}
        onChange={e => setText(e.target.value)}
        onFocus={e => e.target.select()}
        onBlur={e => {
          if (!dropped.current && text !== null) apply(e.target.value)
          dropped.current = false
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            const v = readLength(e.currentTarget.value, unit)
            e.currentTarget.blur() // Commit before onEnter and return Undo to the drawing.
            if (v !== null) onEnter?.(v)
          } else if (e.key === 'Escape') {
            dropped.current = true
            e.stopPropagation()
            e.preventDefault()
            setText(null)
            e.currentTarget.blur()
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            const delta = (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)
            apply(String((parseFloat(shown) || 0) + delta))
          }
        }} />
      <i>{unit}</i>
    </label>
  )
}

export const Section = ({ title, children, tone }: { title: string; children: React.ReactNode; tone?: string }) => <section className={tone}><h2>{title}</h2>{children}</section>

export function MaterialPick({ value, onPick, all, none }: { value: string | undefined; onPick: (name: string | undefined) => void; all?: boolean; none?: string }) {
  const odd = value && !MATERIALS.some(m => m.name === value)
  return <label className="num pick"><span>Material</span><select value={value ?? ''} onChange={e => (e.target.value === '+' ? set({ onMaterial: onPick }) : onPick(e.target.value || undefined))}>
    {none && <option value="">{none}</option>}{odd && <option>{value}</option>}
    {all && <optgroup label="Sheets and extras">{MATERIALS.filter(m => m.use === 'add').map(m => <option key={m.name}>{m.name}</option>)}</optgroup>}
    <optgroup label="Board">{MATERIALS.filter(m => m.use === 'board').map(m => <option key={m.name} value={m.name}>{m.name}, {fix(m.t)} mm{m.hint && `: ${m.hint}`}</option>)}</optgroup><option value="+">New material…</option></select></label>
}

export function Choice<T extends string | number | undefined>({ label, value, options, onPick }: { label: string; value: T | undefined; options: [T, string][]; onPick: (v: T) => void }) {
  return <div className="choice"><span>{label}</span><div className="seg-ctl" role="group" aria-label={label}>{options.map(([v, n]) => <button key={n} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => onPick(v)}>{n}</button>)}</div></div>
}

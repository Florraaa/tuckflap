import { SIDES, type Report, type Side } from './fold'
import { MATERIALS, material } from './materials'
import type { Sheet } from './sheet'
import type { Doc } from './types'

export interface Strength {
  /** Thinnest sides, with their layers; a window makes a side weaker still */
  weakest: { side: Side; layers: number; t: number; holed: boolean }[]
  /** kg on the lowest box of the stack */
  carries: number | null
  /** Other corrugated boards of the same grade against this one */
  boards: { name: string; t: number; stack: number; floor: number }[]
  /** Why stacking cannot be judged */
  refuse: string | null
}
/**
 * A comparison, not a rating. Box crush formulas need a height above 1/7 of the perimeter and plain shipping boxes, which most
 * boxes made here are not, so no load in kilograms is given. Between boards of one grade, crush strength goes with the
 * square root of the thickness (McKee) and stiffness, for the same liners, with its square.
 */
export function strength(doc: Doc, sheet: Sheet, r: Report, boxGrams: number): Strength {
  const sides = SIDES.filter(s => r.clearance[s] !== null && r.wall[s].t > 0).map(side => ({ side, layers: r.wall[side].layers, t: r.wall[side].t, holed: !!r.wall[side].holed }))
  const holed = sides.filter(s => s.holed), least = Math.min(...sides.map(s => s.t)), weakest = holed.length ? holed : sides.filter(s => s.t < least + 0.05)
  const m = sheet.parts[0]?.material ?? material(doc.material), t = sheet.parts[0]?.t ?? doc.board, upright = (['left', 'right', 'front', 'back'] as const).map(s => sides.find(x => x.side === s))
  const refuse = !m.flute ? 'Only corrugated board can be judged here. Test a sample.' : upright.some(w => !w) || !sides.some(s => s.side === 'top') ? 'This shape is open, so stacking can’t be judged. Test a sample.' : upright.some(w => w!.holed) ? 'A wall has an opening, so stacking can’t be judged. Test a sample.' : null
  return {
    weakest, refuse, carries: doc.load && doc.load.stack > 1 ? ((doc.load.stack - 1) * (doc.load.g + boxGrams)) / 1000 : null,
    boards: m.flute ? ['E-flute', 'B-flute', 'C-flute'].filter(n => n !== m.name).map(n => MATERIALS.find(x => x.name === n)!).map(o => ({ name: o.name, t: o.t, stack: Math.sqrt(o.t / t), floor: (o.t / t) ** 2 })) : [],
  }
}

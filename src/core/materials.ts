export interface Material {
  name: string
  /** Usual thickness, mm */
  t: number
  color: string
  /** kg/m³, typical trade values; used for weight estimates only */
  density: number
  /** Corrugated: distance between flutes, mm */
  flute?: number
  /** Below 1 the material is see-through */
  opacity?: number
  use: 'board' | 'add'
  /** Goes in the box but is not made from sheet, so it is never cut or weighed */
  packed?: boolean
  own?: boolean
  /** What it is good for, for people who do not know the trade names */
  hint?: string
}

export const MATERIALS: Material[] = [
  { name: 'Folding carton', t: 0.4, color: '#f1efe8', density: 750, use: 'board', hint: 'light shelf boxes' },
  { name: 'F-flute', t: 0.8, color: '#c79f70', density: 380, flute: 2.4, use: 'board', hint: 'fine corrugated, small boxes' },
  { name: 'E-flute', t: 1.5, color: '#c29a6b', density: 290, flute: 3.3, use: 'board', hint: 'small mailers' },
  { name: 'Greyboard', t: 2, color: '#a9a9a4', density: 630, use: 'board', hint: 'rigid gift boxes' },
  { name: 'B-flute', t: 3, color: '#bd9465', density: 150, flute: 6.3, use: 'board', hint: 'parcels' },
  { name: 'C-flute', t: 4, color: '#b98f60', density: 130, flute: 7.7, use: 'board', hint: 'larger shipping boxes' },
  { name: 'BC-flute', t: 7, color: '#b58b5c', density: 125, flute: 7, use: 'board', hint: 'heavy goods' },
  { name: 'Paper', t: 0.1, color: '#fbfaf6', density: 850, use: 'add' },
  { name: 'Sticker', t: 0.15, color: '#ffffff', density: 900, use: 'add' },
  { name: 'Kraft tape', t: 0.12, color: '#a87a48', density: 900, use: 'add' },
  { name: 'Clear tape', t: 0.05, color: '#dfe9ea', density: 920, opacity: 0.35, use: 'add' },
  { name: 'Double-sided tape', t: 0.15, color: '#e9d58a', density: 950, use: 'add' },
  { name: 'Clear film', t: 0.2, color: '#cfe3ea', density: 1350, opacity: 0.3, use: 'add' },
  { name: 'Foam', t: 5, color: '#4b4d52', density: 30, use: 'add' },
  { name: 'Felt', t: 2, color: '#8a8580', density: 200, use: 'add' },
  { name: 'Ribbon', t: 0.3, color: '#23252a', density: 500, use: 'add' },
  { name: 'Magnet', t: 1.5, color: '#8d949b', density: 7500, use: 'add' },
  { name: 'Packed item', t: 10, color: '#6b7f8c', density: 0, use: 'add', packed: true },
]
/** Add or replace a material of the user's own. */
export function addMaterial(m: Material) { const i = MATERIALS.findIndex(x => x.name.toLowerCase() === m.name.toLowerCase()); if (i >= 0) MATERIALS[i] = m; else MATERIALS.push(m) }
/** Look a material up by name. Unknown names are allowed and keep their own name. */
export function material(name: string | undefined): Material {
  const known = MATERIALS.find(m => m.name.toLowerCase() === name?.trim().toLowerCase())
  return known ?? { name: name?.trim() || 'Board', t: 1, color: '#c29a6b', density: 400, use: 'board' }
}

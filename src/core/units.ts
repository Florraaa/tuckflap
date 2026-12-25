export const formatNumber = (v: number) => String(+v.toFixed(2))

/** A typed length in millimetres: "42", "12,5", "4.2 cm", `4 in`, `5 1/2"`. null when it cannot be read. */
export function readLength(raw: string, unit = 'mm'): number | null {
  const m = raw.trim().replace(',', '.').match(/^([+-]?\d*\.?\d+)?(?:(?:\s+|(?=\d+\/))(\d+)\/(\d+))?\s*(mm|cm|m|in|inch|inches|"|”|″|ft|'|’|°|g|kg)?\.?$/i)
  const f = raw.trim().match(/^(\d+)\/(\d+)\s*(\D*)$/) // a fraction on its own
  if (f) { const v = +f[1] / +f[2]; return isFinite(v) ? scale(v, f[3].trim(), unit) : null }
  if (!m || m[1] === undefined) return null
  const v = +m[1], part = m[2] ? +m[2] / +m[3] : 0
  return isFinite(v + part) ? scale(v < 0 ? v - part : v + part, m[4] ?? '', unit) : null
}
function scale(v: number, name: string, unit: string): number | null {
  const n = name.toLowerCase()
  if (!n) return v
  if (unit === 'g') return n === 'g' ? v : n === 'kg' ? v * 1000 : null
  if (unit !== 'mm') return n === unit ? v : null
  const k = ({ mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4, inches: 25.4, '"': 25.4, '”': 25.4, '″': 25.4, ft: 304.8, "'": 304.8, '’': 304.8 } as Record<string, number>)[n]
  return k ? v * k : null
}

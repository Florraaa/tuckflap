import { classify, type Raw } from '../core/interpret'
import { parsePath } from '../core/svg-path'
import type { Pt } from '../core/types'

const n = (e: Element, a: string) => parseFloat(e.getAttribute(a) ?? '') || 0
function outline(e: Element): string {
  switch (e.tagName) {
    case 'path': return e.getAttribute('d') ?? ''
    case 'line': return `M${n(e, 'x1')} ${n(e, 'y1')}L${n(e, 'x2')} ${n(e, 'y2')}`
    case 'polyline': return `M${e.getAttribute('points')}`
    case 'polygon': return `M${e.getAttribute('points')}Z`
    case 'rect': {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => n(e, a)), rx = Math.min(n(e, 'rx') || n(e, 'ry'), w / 2), ry = Math.min(n(e, 'ry') || n(e, 'rx'), h / 2)
      return rx ? `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z` : `M${x} ${y}H${x + w}V${y + h}H${x}Z`
    }
    default: {
      const cx = n(e, 'cx'), cy = n(e, 'cy'), rx = n(e, 'rx') || n(e, 'r'), ry = n(e, 'ry') || n(e, 'r')
      return `M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx} ${cy}Z`
    }
  }
}

/** Read stroked shapes and text. The browser resolves CSS and transforms. */
export function readSvg(source: string): Raw {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml'), root = parsed.documentElement
  if (root.tagName !== 'svg') throw new Error('This is not a readable SVG file.')
  for (const bad of parsed.querySelectorAll('script, foreignObject, image, font')) bad.remove()
  const view = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number), width = (root.getAttribute('width') ?? '').trim().match(/^([\d.]+(?:e[-+]?\d+)?)\s*(mm|cm|in|pt|pc|px)?$/i)
  // Unitless Illustrator files are 72 units per inch, everything else 96
  const px = 25.4 / (/Adobe Illustrator/.test(source) ? 72 : 96), unit = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px }[width?.[2]?.toLowerCase() ?? 'px']!, wide = parseFloat(width?.[1] ?? '')
  const k = wide > 0 ? (wide * unit) / (view[2] || wide) : px
  for (const a of ['width', 'height', 'viewBox', 'x', 'y']) root.removeAttribute(a) // so that screen units equal file units
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none;width:0;height:0;overflow:hidden'
  const shadow = host.attachShadow({ mode: 'open' }) // keeps the file's CSS out of the app
  const svg = shadow.appendChild(document.importNode(root, true)) as unknown as SVGSVGElement
  document.body.append(host)
  try {
    // Put a real copy where <use> refers to a shape
    for (let depth = 0; depth < 6; depth++) for (const u of [...svg.querySelectorAll<SVGUseElement>('use')].filter(u => !u.closest('defs,symbol')).slice(0, 2000)) {
      const id = (u.getAttribute('href') ?? u.getAttribute('xlink:href') ?? '').slice(1), from = id && svg.querySelector(`[id="${CSS.escape(id)}"]`), g = document.createElementNS(svg.namespaceURI, 'g')
      for (const a of u.attributes) if (!/^(x|y|width|height|href|xlink:href)$/.test(a.name)) g.setAttribute(a.name, a.value)
      g.setAttribute('transform', `${u.getAttribute('transform') ?? ''} translate(${n(u, 'x')} ${n(u, 'y')})`)
      if (from && !from.contains(u)) { const copy = from.cloneNode(true) as Element; copy.setAttribute('data-layer', copy.id); copy.removeAttribute('id'); g.append(...(from.tagName === 'symbol' ? copy.childNodes : [copy])) }
      u.replaceWith(g)
    }
    /** The layer an element is on, or null when it or a layer around it is hidden. A name the rules know wins over a nearer one they don't. */
    const layerOf = (e: Element): string | null => {
      const names: string[] = []
      for (let g: Element | null = e; g && g !== svg; g = g.parentElement) {
        if (getComputedStyle(g).display === 'none') return null
        const name = g.tagName === 'g' && (g.getAttribute('inkscape:label') ?? (g.id || g.getAttribute('data-layer') || '').replace(/_x([0-9A-F]{2})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/_/g, ' ')); if (name) names.push(name)
      }
      return getComputedStyle(e).visibility !== 'visible' ? null : names.find(l => !classify('#ffff00', [], l).unsure) ?? names[0] ?? ''
    }
    const base = svg.getScreenCTM()!.inverse(), raw: Raw = { strokes: [], texts: [], ...(!/^(mm|cm|in|pt|pc)$/i.test(width?.[2] ?? '') && !/Adobe Illustrator/.test(source) && { guess: k }) }
    const at = (e: SVGGraphicsElement) => { const m = base.multiply(e.getScreenCTM()!); return (p: Pt): Pt => [(m.a * p[0] + m.c * p[1] + m.e) * k, -(m.b * p[0] + m.d * p[1] + m.f) * k] }
    for (const e of svg.querySelectorAll<SVGGraphicsElement>('path,line,polyline,polygon,rect,circle,ellipse')) {
      if (e.closest('defs,clipPath,symbol,mask,pattern,marker')) continue
      const layer = layerOf(e), css = getComputedStyle(e), rgb = css.stroke.match(/[\d.]+/g)
      if (layer === null || css.stroke === 'none' || !rgb || css.strokeOpacity === '0') continue
      const m = e.getScreenCTM()!, scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) * k, dash = css.strokeDasharray === 'none' ? [] : css.strokeDasharray.split(/[\s,]+/).map(parseFloat).map(v => v * scale)
      raw.strokes.push({ color: '#' + rgb.slice(0, 3).map(v => Math.round(+v).toString(16).padStart(2, '0')).join(''), dash, layer, pieces: parsePath(outline(e)).map(p => p.map(at(e))) })
    }
    for (const e of svg.querySelectorAll<SVGTextElement>('text')) { if (layerOf(e) === null || e.closest('defs,symbol')) continue; const b = e.getBBox(); raw.texts.push({ text: (e.textContent ?? '').replace(/\s+/g, ' ').trim(), at: at(e)([b.x + b.width / 2, b.y + b.height / 2]) }) }
    return raw
  } finally { host.remove() }
}

/*
 * Saneado de SVG por RECONSTRUCCIÓN con lista blanca (SEC-23). Sin dependencias.
 *
 * En vez de buscar patrones peligrosos en el texto (lista negra, evitable con entidades,
 * espacios, mayúsculas o namespaces), se analiza el XML con un lector estricto y se ESCRIBE un
 * SVG nuevo solo con elementos y atributos permitidos. Lo que se guarda (y recibe el navegador)
 * lo genera este código: escapado, bien formado y siempre en el namespace SVG, así que no hay
 * diferencias de interpretación entre este lector y el del navegador.
 *
 * Reglas:
 *  - Rechaza (null): UTF-8 o XML mal formado, `<!DOCTYPE` con subconjunto interno (entidades),
 *    entidades con nombre distintas de las 5 de XML, elementos activos (`script`,
 *    `foreignObject`, animaciones, `handler`, `a`…), atributos `on*`, `href` que no sea `#id` (o
 *    una imagen raster en `data:` dentro de `<image>`), CSS con `@import`, `url()` externo o
 *    escapes, y elementos dentro de `<style>`.
 *  - Descarta sin rechazar: comentarios, instrucciones de proceso, `<!DOCTYPE` sin subconjunto,
 *    `metadata`, elementos y atributos desconocidos (p. ej. `inkscape:*`, `sodipodi:*`, `data-*`)
 *    con todo su contenido, y las declaraciones de namespace (la salida declara las suyas).
 */

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const MAX_DEPTH = 256

/** Elementos que se conservan (dibujo, texto, pintura y filtros sin carga externa). */
// biome-ignore format: lista larga
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse',
  'line', 'polyline', 'polygon', 'text', 'tspan', 'textPath', 'linearGradient',
  'radialGradient', 'stop', 'clipPath', 'mask', 'pattern', 'marker', 'image', 'style', 'filter',
  'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feDropShadow', 'feFlood',
  'feFuncA', 'feFuncB', 'feFuncG', 'feFuncR', 'feGaussianBlur', 'feMerge', 'feMergeNode',
  'feMorphology', 'feOffset',
])

/** Elementos con comportamiento activo o contenido embebido: el archivo entero se rechaza. */
// biome-ignore format: lista larga
const FORBIDDEN_ELEMENTS = new Set([
  'script', 'foreignobject', 'iframe', 'embed', 'object', 'handler', 'listener', 'animate',
  'animatemotion', 'animatetransform', 'animatecolor', 'set', 'discard', 'feimage', 'a',
  'audio', 'video', 'canvas', 'html', 'body', 'meta', 'link', 'base', 'form', 'input',
])

/** Atributos que se conservan (geometría, pintura, texto, filtros). */
// biome-ignore format: lista larga
const ATTRIBUTES = new Set([
  'id', 'class', 'style', 'transform', 'viewBox', 'preserveAspectRatio', 'width', 'height',
  'x', 'y', 'x1', 'x2', 'y1', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy', 'fr', 'd',
  'points', 'pathLength', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
  'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'color', 'display', 'visibility',
  'overflow', 'clip-path', 'clip-rule', 'clipPathUnits', 'mask', 'maskUnits',
  'maskContentUnits', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'offset',
  'stop-color', 'stop-opacity', 'patternUnits', 'patternContentUnits', 'patternTransform',
  'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient', 'marker-start',
  'marker-mid', 'marker-end', 'font-family', 'font-size', 'font-weight', 'font-style',
  'font-variant', 'font-stretch', 'text-anchor', 'dominant-baseline', 'alignment-baseline',
  'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration', 'writing-mode',
  'dx', 'dy', 'rotate', 'textLength', 'lengthAdjust', 'startOffset', 'filter', 'filterUnits',
  'primitiveUnits', 'in', 'in2', 'result', 'stdDeviation', 'flood-color', 'flood-opacity',
  'lighting-color', 'operator', 'k1', 'k2', 'k3', 'k4', 'values', 'type', 'mode',
  'tableValues', 'slope', 'intercept', 'amplitude', 'exponent', 'radius', 'mix-blend-mode',
  'isolation', 'vector-effect', 'shape-rendering', 'image-rendering', 'text-rendering',
  'color-interpolation', 'color-interpolation-filters', 'paint-order', 'version', 'xml:space',
  'href', 'xlink:href', 'media',
])

const NAME = /^[A-Za-z_][\w.:-]*$/
const WS = /\s*/y
const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/y
const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const RASTER_DATA_URI = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/
/** Funciones y reglas de CSS que cargan recursos o ejecutan algo. */
const CSS_FORBIDDEN = [
  '\\',
  '@import',
  '@font-face',
  '@namespace',
  'expression(',
  'javascript:',
  '-moz-binding',
  'behavior:',
  'image-set(',
  'src(',
  'element(',
  'cross-fade(',
]

class Rejected extends Error {}
const reject = (): never => {
  throw new Rejected()
}

function codePoint(n: number): string {
  const valid =
    n === 0x9 ||
    n === 0xa ||
    n === 0xd ||
    (n >= 0x20 && n <= 0xd7ff) ||
    (n >= 0xe000 && n <= 0xfffd) ||
    (n >= 0x10000 && n <= 0x10ffff)
  return valid ? String.fromCodePoint(n) : reject()
}

/** Decodifica las referencias de XML; una entidad con nombre desconocida → rechazo. */
function decodeEntities(raw: string): string {
  if (raw.includes('<')) reject()
  return raw.replace(/&([^;\s&]*);?/g, (m, ref: string) => {
    if (!m.endsWith(';')) return reject()
    if (ref.startsWith('#x') || ref.startsWith('#X')) {
      if (!/^[0-9a-fA-F]{1,6}$/.test(ref.slice(2))) return reject()
      return codePoint(Number.parseInt(ref.slice(2), 16))
    }
    if (ref.startsWith('#')) {
      if (!/^\d{1,7}$/.test(ref.slice(1))) return reject()
      return codePoint(Number.parseInt(ref.slice(1), 10))
    }
    return PREDEFINED[ref] ?? reject()
  })
}

const escapeText = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;')

/** Texto sin espacios ni controles (como lo normaliza el navegador en una URL), en minúsculas. */
const compact = (s: string) =>
  [...s]
    .filter((ch) => {
      const n = ch.codePointAt(0) ?? 0
      return n > 0x20 && (n < 0x7f || n > 0x9f)
    })
    .join('')
    .toLowerCase()

/** CSS sin carga externa ni trucos de escape: el único `url()` admitido es `url(#id)`. */
function cssIsSafe(css: string): boolean {
  const c = compact(css)
  if (CSS_FORBIDDEN.some((f) => c.includes(f))) return false
  const closed = [...c.matchAll(/url\(([^)]*)\)/g)]
  if (closed.some((m) => !/^['"]?#[\w.:-]*['"]?$/.test(m[1] ?? ''))) return false
  // `url(` sin cerrar o con paréntesis anidados no se interpreta aquí: fuera.
  return (c.match(/url\(/g)?.length ?? 0) === closed.length
}

/** Valor permitido para el atributo; rechaza lo activo. */
function attrValue(element: string, name: string, value: string): string {
  if (name === 'href' || name === 'xlink:href') {
    const v = value.trim()
    if (/^#[\w.:-]+$/.test(v)) return v
    if (element === 'image' && RASTER_DATA_URI.test(v)) return v.replace(/\s/g, '')
    return reject()
  }
  if (name === 'style' || /url\(/i.test(value)) return cssIsSafe(value) ? value : reject()
  if (compact(value).includes('javascript:')) return reject()
  return value
}

interface Frame {
  name: string
  /** false: elemento descartado (y todo su contenido). */
  keep: boolean
}

/** SVG reconstruido (UTF-8) o null si no es un SVG aceptable. `bytes` es el archivo subido. */
export function sanitizeSvg(bytes: Uint8Array): Uint8Array | null {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
  try {
    return new TextEncoder().encode(rebuild(text.replace(/^﻿/, '')))
  } catch (err) {
    if (err instanceof Rejected) return null
    throw err
  }
}

function rebuild(src: string): string {
  const out: string[] = []
  const stack: Frame[] = []
  /** Cuántos elementos de la pila se descartan (si > 0, nada de lo de dentro se escribe). */
  let dropped = 0
  let rootSeen = false
  let usesXlink = false
  let i = 0
  const inStyle = () => stack.at(-1)?.name === 'style'

  const emitText = (raw: string) => {
    if (stack.length === 0) {
      if (raw.trim()) reject()
      return
    }
    if (dropped > 0) return
    if (inStyle() && !cssIsSafe(raw)) reject()
    out.push(escapeText(raw))
  }

  const openTag = (lt: number): number => {
    const name = /^<([^\s/>]+)/.exec(src.slice(lt, lt + 256))?.[1] ?? ''
    if (!NAME.test(name)) return reject()
    let j = lt + 1 + name.length
    const attrs: [string, string][] = []
    const seen = new Set<string>()
    for (;;) {
      WS.lastIndex = j
      const ws = WS.exec(src)?.[0].length ?? 0
      j += ws
      if (src.startsWith('/>', j) || src[j] === '>') break
      if (ws === 0) reject()
      ATTR.lastIndex = j
      const a = ATTR.exec(src)
      if (!a?.[1] || !NAME.test(a[1]) || seen.has(a[1])) return reject()
      seen.add(a[1])
      attrs.push([a[1], decodeEntities(a[3] ?? a[4] ?? '')])
      j += a[0].length
    }
    const selfClosing = src.startsWith('/>', j)

    const lower = name.toLowerCase()
    const local = lower.slice(lower.indexOf(':') + 1)
    if (FORBIDDEN_ELEMENTS.has(local)) reject()
    if (attrs.some(([an]) => /^(?:.*:)?on/i.test(an))) reject()
    // `<style>` solo admite texto (CSS): un elemento dentro aportaría texto sin revisar.
    if (inStyle()) reject()
    if (stack.length === 0) {
      if (rootSeen || name !== 'svg') reject()
      rootSeen = true
    }
    if (stack.length >= MAX_DEPTH) reject()

    const keep = ELEMENTS.has(name)
    if (keep && dropped === 0) {
      let tag = `<${name}`
      for (const [an, av] of attrs) {
        if (!ATTRIBUTES.has(an)) continue
        const v = attrValue(name, an, av)
        if (an === 'xlink:href') usesXlink = true
        tag += ` ${an}="${escapeAttr(v)}"`
      }
      out.push(`${tag}${selfClosing ? '/>' : '>'}`)
    } else {
      // Aun descartado, lo activo invalida el archivo (no se "esconde" dentro de un desconocido).
      for (const [an, av] of attrs) if (ATTRIBUTES.has(an)) attrValue(name, an, av)
    }
    if (!selfClosing) {
      stack.push({ name, keep })
      if (!keep) dropped++
    }
    return j + (selfClosing ? 2 : 1)
  }

  while (i < src.length) {
    const lt = src.indexOf('<', i)
    if (lt < 0) {
      emitText(decodeEntities(src.slice(i)))
      break
    }
    if (lt > i) emitText(decodeEntities(src.slice(i, lt)))
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4)
      if (end < 0) reject()
      i = end + 3
    } else if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9)
      if (end < 0 || stack.length === 0) reject()
      emitText(src.slice(lt + 9, end))
      i = end + 3
    } else if (src.startsWith('<!', lt)) {
      // Solo `<!DOCTYPE …>` antes de la raíz y sin subconjunto interno (`[`: entidades).
      const end = src.indexOf('>', lt)
      const decl = end < 0 ? '' : src.slice(lt, end)
      if (end < 0 || rootSeen || !/^<!DOCTYPE\s/i.test(decl) || decl.includes('[')) reject()
      i = end + 1
    } else if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2)
      if (end < 0) reject()
      i = end + 2
    } else if (src.startsWith('</', lt)) {
      const end = src.indexOf('>', lt)
      if (end < 0) reject()
      const name = src.slice(lt + 2, end).trim()
      const top = stack.pop()
      if (!top || top.name !== name) reject()
      if (top && !top.keep) dropped--
      else if (dropped === 0) out.push(`</${name}>`)
      i = end + 1
    } else {
      i = openTag(lt)
    }
  }
  if (stack.length > 0 || !rootSeen) reject()
  const svg = out.join('')
  const ns = `<svg xmlns="${SVG_NS}"${usesXlink ? ` xmlns:xlink="${XLINK_NS}"` : ''}`
  return `<?xml version="1.0" encoding="UTF-8"?>\n${ns}${svg.slice('<svg'.length)}`
}

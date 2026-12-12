import type { HttpFetch } from '../../../integrations/http'
import { readLimited } from '../../../integrations/http'
import { type SafeFetchResult, safeFetch } from '../../inbox-messages/safe-fetch'
import type { TargetPolicy } from '../../webhooks-out/ssrf'

/*
 * BÚSQUEDA EN INTERNET del copiloto del equipo: el buscador PROPIO y la lectura de páginas.
 *   1. `searchWeb`: SearXNG de la red interna (`SEARXNG_URL`, `/search?format=json`), con plazo y
 *      tope de bytes. Solo resultados http/https, sin repetidos, un dominio distinto primero.
 *   2. `readPage`: la página por `safeFetch` (anti-SSRF ESTRICTO: https, sin credenciales ni nombres
 *      internos, TODAS las IP públicas —nada de 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16,
 *      ::1, fc00::/7, fe80::/10…—, conexión a la IP ya validada y CADA redirección validada igual),
 *      con plazo total y tope de bytes; del HTML queda SOLO texto (`cleanHtml`).
 * El texto es de terceros: viaja a la IA como DATO no confiable (web-search.ts) y nunca a la
 * bitácora del chat.
 */

export interface WebHit {
  url: string
  domain: string
  title: string
  snippet: string
}

export class SearchUnavailable extends Error {
  constructor(reason: string) {
    super(`buscador no disponible: ${reason}`)
    this.name = 'SearchUnavailable'
  }
}

export const SEARCH_TIMEOUT_MS = 8_000
const SEARCH_MAX_BYTES = 1024 * 1024
export const PAGE_MAX_BYTES = 400 * 1024
export const PAGE_TIMEOUT_MS = 6_000
export const PAGE_TEXT_CHARS = 2_500
export const MAX_HITS = 5

/** Lectura de páginas (inyectable en pruebas, como `webhookNet`). */
export const webSearchNet = {
  fetchPage: (url: string, policy: TargetPolicy): Promise<SafeFetchResult | null> =>
    safeFetch(url, {
      policy,
      maxBytes: PAGE_MAX_BYTES,
      timeoutMs: PAGE_TIMEOUT_MS,
      accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8',
    }),
}

const clip = (s: unknown, max: number) =>
  typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : ''

export const domainOf = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** Resultados del JSON de SearXNG → hasta `MAX_HITS`, http/https, sin repetidos, dominios variados. */
export function pickHits(raw: unknown, max = MAX_HITS): WebHit[] {
  const results = (raw as { results?: unknown })?.results
  if (!Array.isArray(results)) return []
  const seen = new Set<string>()
  const all: WebHit[] = []
  for (const r of results.slice(0, 40)) {
    const url = clip((r as { url?: unknown })?.url, 2000)
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue
    const domain = domainOf(url)
    if (!domain) continue
    seen.add(url)
    all.push({
      url,
      domain,
      title: clip((r as { title?: unknown }).title, 300),
      snippet: clip((r as { content?: unknown }).content, 600),
    })
  }
  const domains = new Set<string>()
  const first = all.filter((h) => !domains.has(h.domain) && domains.add(h.domain))
  const rest = all.filter((h) => !first.includes(h))
  return [...first, ...rest].slice(0, max)
}

/** Busca en el SearXNG propio. Lanza `SearchUnavailable` si no responde o no es JSON. */
export async function searchWeb(
  fetchFn: HttpFetch,
  base: string,
  query: string,
): Promise<WebHit[]> {
  const url = new URL('/search', base)
  url.searchParams.set('q', query)
  url.searchParams.set('format', 'json')
  url.searchParams.set('language', 'es-CO')
  url.searchParams.set('safesearch', '1')
  let res: Response
  try {
    res = await fetchFn(url.toString(), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    })
  } catch (err) {
    throw new SearchUnavailable(err instanceof Error ? err.name : 'red')
  }
  if (!res.ok) throw new SearchUnavailable(`HTTP ${res.status}`)
  try {
    const bytes = await readLimited(res, SEARCH_MAX_BYTES, () => new Error('grande'))
    return pickHits(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    throw new SearchUnavailable('respuesta inválida')
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  uuml: 'ü',
  iquest: '¿',
  iexcl: '¡',
  sup2: '²',
  deg: '°',
  laquo: '«',
  raquo: '»',
  ndash: '–',
  mdash: '—',
  hellip: '…',
}

const codePoint = (n: number) =>
  Number.isFinite(n) && n > 31 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff)
    ? String.fromCodePoint(n)
    : ' '

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,8});/gi, (m, e: string) => {
    if (e[0] === '#') {
      return codePoint(
        e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1)),
      )
    }
    return ENTITIES[e] ?? m
  })
}

/** ¿Carácter de control (salvo el salto de línea) o invisible (texto oculto, marcas de dirección)? */
const invisible = (c: number) =>
  (c < 32 && c !== 10) ||
  c === 127 ||
  (c >= 0x200b && c <= 0x200f) ||
  (c >= 0x202a && c <= 0x202e) ||
  (c >= 0x2060 && c <= 0x2064) ||
  c === 0xfeff

function stripInvisible(s: string): string {
  let out = ''
  for (const ch of s) out += invisible(ch.codePointAt(0) ?? 0) ? ' ' : ch
  return out
}

/** Bloques que nunca son contenido: código, estilos, menús, pies, formularios, incrustados. */
const DROP =
  /<(script|style|noscript|template|svg|iframe|object|embed|canvas|head|nav|footer|header|aside|form|button|select)\b[\s\S]*?<\/\1\s*>/gi
const BLOCK =
  /<\/?(p|div|section|article|main|li|ul|ol|tr|td|th|table|h[1-6]|br|hr|dd|dt|blockquote)\b[^>]*>/gi

/**
 * HTML → TEXTO plano: sin scripts, estilos, comentarios, menús ni etiquetas; entidades decodificadas,
 * sin caracteres de control ni invisibles, espacios compactados. Si hay <main>/<article>, solo eso.
 */
export function cleanHtml(html: string, maxChars = PAGE_TEXT_CHARS): string {
  let h = html.replace(/<!--[\s\S]*?-->/g, ' ')
  const main = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1\s*>/i.exec(h)?.[2]
  if (main && main.replace(/<[^>]*>/g, '').trim().length > 300) h = main
  h = h
    .replace(DROP, ' ')
    .replace(BLOCK, '\n')
    .replace(/<[^>]*>/g, ' ')
  const text = stripInvisible(decodeEntities(h))
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ *\n[\n ]*/g, '\n')
    .trim()
  return text.length > maxChars ? `${text.slice(0, maxChars).trimEnd()}…` : text
}

function charsetOf(contentType: string): string {
  const cs = /charset=["']?([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase() ?? 'utf-8'
  return ['utf-8', 'utf8', 'iso-8859-1', 'latin1', 'windows-1252'].includes(cs) ? cs : 'utf-8'
}

/** Texto limpio de UNA página (null si no es segura, no es HTML/texto o no respondió a tiempo). */
export async function readPage(url: string, policy: TargetPolicy): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<null>((resolve) => {
    // Plazo TOTAL (con redirecciones): el copiloto no espera a una página lenta.
    timer = setTimeout(() => resolve(null), PAGE_TIMEOUT_MS + 1_000)
  })
  try {
    const page = await Promise.race([webSearchNet.fetchPage(url, policy), deadline])
    if (!page) return null
    const type = page.contentType
    if (!type.includes('html') && !type.includes('text/plain')) return null
    const raw = new TextDecoder(charsetOf(type)).decode(page.body.slice(0, PAGE_MAX_BYTES))
    const text = type.includes('html') ? cleanHtml(raw) : cleanHtml(raw.replace(/</g, ' '))
    return text.length >= 40 ? text : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

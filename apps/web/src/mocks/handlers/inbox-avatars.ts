import { type HttpHandler, HttpResponse, http } from 'msw'
import { mockSessionUser, v1 } from './shared-b'

/*
 * Fotos de perfil de ejemplo para el modo demo: retratos ilustrados GENERADOS en SVG
 * (sin fotos de terceros: libres de derechos). La API real sirve WebP guardados; aquí basta una
 * imagen por conversación. Igual que la API: solo lectura no recibe fotos (FIELD_POLICY) y la
 * ruta le responde 404.
 */

const SKIN = ['#f1c7a5', '#d9a47f', '#b9805a', '#8d5a3b', '#f5d6bf', '#c68e67']
const HAIR = ['#2b1d14', '#5a3a22', '#a5672c', '#1e1e24', '#7b4b2a', '#3a2a20']
const BACK = [
  ['#cfe8e1', '#8fc9b9'],
  ['#f6e0c4', '#e9b98a'],
  ['#dbe2f7', '#9fb0e6'],
  ['#f3d9e6', '#df9fbf'],
  ['#d8ecf3', '#8ec4d8'],
  ['#e8e4d6', '#c3b88f'],
]
const SHIRT = ['#2f6f5e', '#b4552d', '#3b4f9e', '#9c3f6e', '#2b7a94', '#6b5d2e']

function hash(s: string): number {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h
}

const pick = <T>(list: readonly T[], n: number): T => list[n % list.length] as T

/** Retrato ilustrado (cabeza, cabello y hombros) con colores estables por conversación. */
export function portraitSvg(seed: string): string {
  const h = hash(seed)
  const [b1, b2] = pick(BACK, h)
  const skin = pick(SKIN, h >>> 3)
  const hair = pick(HAIR, h >>> 6)
  const shirt = pick(SHIRT, h >>> 9)
  const long = (h >>> 12) % 2 === 0
  const hairPath = long
    ? '<path d="M178 250c-6-92 38-142 82-142s88 50 82 142c-8 70-16 92-22 122H200c-6-30-14-52-22-122z"/>'
    : '<path d="M184 226c-4-74 30-114 76-114s80 40 76 114c-22-34-48-48-76-48s-54 14-76 48z"/>'
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 520" width="640" height="640">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${b1}"/><stop offset="1" stop-color="${b2}"/></linearGradient></defs>
<rect width="520" height="520" fill="url(#g)"/>
<g fill="${hair}">${hairPath}</g>
<path d="M92 520c10-96 80-148 168-148s158 52 168 148z" fill="${shirt}"/>
<path d="M228 330h64v56c-10 14-54 14-64 0z" fill="${skin}"/>
<ellipse cx="260" cy="246" rx="74" ry="90" fill="${skin}"/>
<g fill="${hair}"><path d="M186 232c2-62 34-96 74-96s72 34 74 96c-18-30-44-44-74-44s-56 14-74 44z"/></g>
</svg>`
}

/** URL de la miniatura del mock (como la de la API: relativa a `/api`, con versión). */
export function mockAvatarUrl(convId: string): string | null {
  if (mockSessionUser()?.role === 'read_only') return null
  return `/v1/inbox/${convId}/avatar?v=demo${hash(convId) % 97}`
}

/** ¿Este chat tiene foto en la demo? (QR de WhatsApp; no todos: también se ven iniciales). */
export const mockHasPhoto = (index: number, channel: string, provider: string | undefined) =>
  channel === 'whatsapp' && (provider ?? 'evolution') === 'evolution' && index % 3 !== 1

/** Foto del lead (misma ruta que la API: `/v1/leads/:id/avatar`) para las escalaciones de la demo. */
export const mockLeadAvatarUrl = (leadId: string): string | null =>
  mockSessionUser()?.role === 'read_only' || hash(leadId) % 3 === 1
    ? null
    : `/v1/leads/${leadId}/avatar?v=demo${hash(leadId) % 97}`

export const inboxAvatarHandlers: HttpHandler[] = [
  http.get(v1('/leads/:id/avatar'), ({ params }) =>
    mockSessionUser()?.role === 'read_only'
      ? HttpResponse.json(
          { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
          { status: 404 },
        )
      : new HttpResponse(portraitSvg(String(params.id)), {
          headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=86400' },
        }),
  ),
  http.get(v1('/inbox/:id/avatar'), ({ params }) => {
    if (mockSessionUser()?.role === 'read_only') {
      return HttpResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' } },
        { status: 404 },
      )
    }
    return new HttpResponse(portraitSvg(String(params.id)), {
      headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=86400' },
    })
  }),
]

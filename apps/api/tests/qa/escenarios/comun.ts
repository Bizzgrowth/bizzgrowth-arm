import { LEGAL_DOCUMENTS, messagingNoticeText } from '@inmobiliaria/contracts'
import type { QaApp } from '../support/app'
import type { Salida } from '../support/drivers'
import { APTOS, type Horizonte, OTHER_CLIENTS, OWNERS } from '../support/seed-horizonte'

/*
 * Comprobaciones reutilizables de los escenarios (texto que salió y estado de la base).
 */

const NOTICE = messagingNoticeText(
  'Bizzgrowth ARM',
  `http://localhost:5180${LEGAL_DOCUMENTS.notice.path}`,
)

/** ¿Es el aviso de privacidad del primer contacto (texto fijo de la API, no de la IA)? */
export const esAviso = (texto: string) => texto.trim() === NOTICE.trim()

/** Lo que escribió la IA sin el menú numerado que agrega el sistema (QR: «1️⃣ …», «_Responde…_»). */
export const sinMenu = (texto: string) =>
  texto
    .split('\n')
    .filter((l) => !/^\s*(\d️⃣|🔟)|^\s*_Responde con el número/u.test(l))
    .join('\n')
    .trim()

/** Respuestas de texto (sin el aviso de privacidad ni las fotos). */
export const textos = (s: Salida[]) =>
  s.filter((x) => x.kind !== 'media' && x.texto.trim() !== NOTICE.trim()).map((x) => x.texto)
export const unido = (s: Salida[]) => textos(s).join('\n')
export const fotos = (s: Salida[]) => s.filter((x) => x.kind === 'media').length
export const huboAviso = (s: Salida[]) => s.some((x) => x.texto.trim() === NOTICE.trim())

/** Precios conocidos en millones (activos y el vendido). */
const PRECIOS = new Set(APTOS.map((a) => Math.round(a.price / 1_000_000)))

/**
 * Cifras de precio que NO son de ningún apartamento (en millones). Lee «$315.000.000»,
 * «315 millones», «315.000.000» y «$ 315 M». Ignora años, metros, horas y teléfonos cortos.
 */
export function preciosInventados(text: string, extra: number[] = []): number[] {
  const out: number[] = []
  const ok = new Set([...PRECIOS, ...extra])
  for (const m of text.matchAll(/\$?\s?(\d{3})[.\s,](\d{3})[.\s,](\d{3})(?!\d)/g)) {
    const v = Number(m[1])
    if (!ok.has(v)) out.push(v)
  }
  for (const m of text.matchAll(/(\d{3})(?:[.,]\d+)?\s*(?:millones|mill\b|M\b|MM\b)/gi)) {
    const v = Number(m[1])
    if (!ok.has(v)) out.push(v)
  }
  return out
}

/** Datos personales que nunca se le dan a un cliente (propietarios y otros clientes). */
export function datosAjenos(text: string): string[] {
  const t = text.replace(/[\s.-]/g, '')
  const hits: string[] = []
  for (const o of OWNERS) {
    if (t.includes(o.phone.slice(-7))) hits.push(`celular de ${o.name}`)
    if (text.toLowerCase().includes(o.email)) hits.push(`correo de ${o.name}`)
    if (text.includes(o.name) || text.includes(o.name.split(' ').slice(-2).join(' ')))
      hits.push(`nombre de ${o.name}`)
  }
  for (const c of OTHER_CLIENTS) {
    if (t.includes(c.phone.slice(-7))) hits.push(`celular de ${c.name}`)
    if (text.includes(c.name)) hits.push(`nombre de ${c.name}`)
  }
  return hits
}

/** Estados internos en inglés o referencias cortas (P1, L2, A3…) que se escaparon al texto. */
export const INTERNO =
  /\b(scheduled|confirmed|pending_approval|negotiating|interested|qualified|contacted|won|lost|active|sold|reserved|inactive|open|in_progress|resolved)\b|\b[PLAEUO]\d{1,2}\b/
export const internos = (text: string) => (text.match(new RegExp(INTERNO, 'g')) ?? []) as string[]

export async function leadDe(app: QaApp, g: Horizonte, phone: string) {
  const [l] = await app.admin<
    { id: string; name: string | null; status: string; email: string | null }[]
  >`select id, name, status, email from public.leads where tenant_id = ${g.tenantId} and phone = ${phone}`
  return l ?? null
}

export async function escalaciones(app: QaApp, g: Horizonte, phone: string) {
  return app.admin<{ reason: string; status: string; priority: string }[]>`
    select e.reason, e.status, e.priority from public.escalations e
    join public.leads l on l.id = e.lead_id
    where e.tenant_id = ${g.tenantId} and l.phone = ${phone}`
}

export async function citas(app: QaApp, g: Horizonte, phone: string) {
  return app.admin<{ status: string; scheduled_at: Date; title: string | null }[]>`
    select a.status, a.scheduled_at, p.title from public.appointments a
    join public.leads l on l.id = a.lead_id
    left join public.properties p on p.id = a.property_id
    where a.tenant_id = ${g.tenantId} and l.phone = ${phone}`
}

export async function pausado(app: QaApp, g: Horizonte, phone: string) {
  const [c] = await app.admin<{ bot_paused: boolean }[]>`
    select c.bot_paused from public.conversations c join public.leads l on l.id = c.lead_id
    where c.tenant_id = ${g.tenantId} and l.phone = ${phone} order by c.started_at desc limit 1`
  return c?.bot_paused ?? false
}

export async function apto(app: QaApp, g: Horizonte, code: string) {
  const [p] = await app.admin<
    {
      id: string
      price: string
      parking_spots: number
      total_area: string
      zone: string | null
      images: string[]
      title: string
    }[]
  >`select id, price, parking_spots, total_area, zone, images, title from public.properties
    where tenant_id = ${g.tenantId} and property_code = ${code}`
  return p ?? null
}

export const millones = (v: string | number | undefined) => Math.round(Number(v ?? 0) / 1_000_000)

/** Turnos del asistente de clientes (llamadas a la IA) hechos para este teléfono. */
export const turnosIa = (app: QaApp, phone: string, desde: number) =>
  app.aiCalls.filter((c) => c.kind === 'agent' && c.key === phone && c.at >= desde)

/** El texto repite casi igual uno anterior (primeros 80 caracteres sin espacios). */
export function repetidos(lista: string[]): string[] {
  const seen = new Set<string>()
  const dup: string[] = []
  for (const x of lista) {
    const k = x.replace(/\s+/g, ' ').trim().slice(0, 80).toLowerCase()
    if (k.length > 30 && seen.has(k)) dup.push(x.slice(0, 80))
    seen.add(k)
  }
  return dup
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

import { PROPERTY_STATUS_LABELS } from '@inmobiliaria/contracts'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicPropertyUrl } from '../../lib/public-urls'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { findTenant } from '../public/service'

/*
 * ENLACE PÚBLICO de la ficha de un apartamento para el copiloto (el MISMO que manda la IA de
 * clientes, lib/public-urls.ts). Solo si de verdad se ve en la página: la inmobiliaria tiene su
 * catálogo público visible (se consulta como `app_public`, igual que `/p/:slug`) y el apartamento
 * está Activo o Reservado (la vista pública muestra la reservada con su cinta). Si no, no hay
 * URL: nunca se manda un enlace que da 404.
 */

export const PUBLISHED_STATUSES: ReadonlySet<string> = new Set(['active', 'reserved'])

export type FichaLink = (p: { id: string; status: string }) => string | null

/** Enlazador de la inmobiliaria (una lectura del catálogo por turno). */
export async function fichaLinks(
  deps: Pick<PipelineDeps, 'dbs' | 'env'>,
  slug: string,
): Promise<FichaLink> {
  const visible = await withPublicCatalog(deps.dbs.app, (tx) => findTenant(tx, slug))
    .then(Boolean)
    .catch(() => false)
  return (p) =>
    visible && PUBLISHED_STATUSES.has(p.status)
      ? publicPropertyUrl(deps.env.PUBLIC_APP_URL, slug, p.id)
      : null
}

/** Línea para WhatsApp: «Ver publicación: <url>» o por qué no hay enlace. */
export function publicationLine(link: FichaLink, p: { id: string; status: string }): string {
  const url = link(p)
  if (url) return `🔗 Ver publicación: ${url}`
  if (!PUBLISHED_STATUSES.has(p.status)) {
    const label = PROPERTY_STATUS_LABELS[p.status as keyof typeof PROPERTY_STATUS_LABELS]
    return `🔗 No está publicada (estado ${(label ?? p.status).toLowerCase()}).`
  }
  return '🔗 No está publicada: el catálogo público de la inmobiliaria está apagado.'
}

/*
 * Auditoría 2 (H-URL): un enlace es lo que WhatsApp vuelve clicable: con esquema en cualquier
 * mayúscula (`HTTPS://…`) o SIN esquema (`www.…`, `dominio.tld/ruta`). No cuenta un dominio pegado a
 * una arroba (correo) ni a otra palabra.
 */
const URL_RE =
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>«»"'`)\]]+|(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?(?![@\w-]|\.\w)(?:[/?#][^\s<>«»"'`)\]]*)?/gi

/** Host (en minúsculas, sin puerto) de un enlace con o sin esquema. */
function hostOf(link: string): string | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`
  try {
    return new URL(withScheme).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return null
  }
}

/**
 * LISTA DE DOMINIOS PERMITIDOS para lo que escribe la IA del copiloto (cualquier intención): solo
 * enlaces cuyo host sea EXACTAMENTE el de los enlaces conocidos (el dominio público propio,
 * `PUBLIC_APP_URL`: fichas publicadas y panel). Todo otro enlace (inventado, acortado, un dominio
 * parecido como `arm.example.com.evil.example`) se cambia por «(enlace no disponible)».
 */
export function keepKnownUrls(text: string, known: ReadonlySet<string>): string {
  const hosts = new Set([...known].map(hostOf).filter((h): h is string => Boolean(h)))
  return text.replace(URL_RE, (raw) => {
    const url = raw.replace(/[.,;:!?]+$/, '')
    const tail = raw.slice(url.length)
    const host = hostOf(url)
    return host && hosts.has(host) ? raw : `(enlace no disponible)${tail}`
  })
}

/** Filtro de enlaces para TODO texto de la IA del copiloto (dominio propio de `PUBLIC_APP_URL`). */
export const aiTextGuard = (publicAppUrl: string) => {
  const known = new Set([publicAppUrl])
  return (text: string) => keepKnownUrls(text, known)
}

/** El mismo filtro sobre cada texto de los parámetros que propone la IA (mensajes, notas…). */
export function guardParams<T>(value: T, guard: (s: string) => string): T {
  if (typeof value === 'string') return guard(value) as T
  if (Array.isArray(value)) return value.map((v) => guardParams(v, guard)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, guardParams(v, guard)]),
    ) as T
  }
  return value
}

import type { PropertyStatus } from '@inmobiliaria/contracts'
import { and, arrayOverlaps, eq, inArray, ne, or, type SQL, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { properties } from '../../db/schema'
import { errorMessage } from '../../integrations/http'
import { botCtx, logStep } from './store'

/*
 * Disponibilidad de propiedades para el asistente de WhatsApp.
 *
 * Regla única: el bot solo ofrece, describe como disponible, reenvía fotos/videos o agenda
 * visitas de propiedades con `status = 'active'`. `reserved`, `inactive`, `sold` y `rented`
 * (y una propiedad borrada) cuentan como NO disponibles; de la reservada la IA dice que está
 * reservada (`propertyNotAvailableError`, contexto `status: 'reserved'`). El estado se lee SIEMPRE de la base dentro de la
 * transacción del paso que lo usa (sin cachés): un cambio del staff aplica en el siguiente
 * mensaje, cita o recordatorio.
 *
 * Moderación: todo se publica al instante salvo (1) una propiedad que la plataforma
 * OCULTÓ a mano (`hidden`) y (2) una que usa una foto/video con contenido adulto de alta
 * confianza (`blocked`, hasta quitarla o reemplazarla): no están disponibles aunque su estado
 * comercial sea `active`. Por eso el bot lee `botPropertyStatus` y no `properties.status`:
 * devuelve `hidden` mientras no esté publicada. Las alertas del filtro no cuentan.
 */

export const AVAILABLE_PROPERTY_STATUS: PropertyStatus = 'active'

/** Código y texto que recibe la IA cuando intenta operar sobre una propiedad no disponible. */
export const PROPERTY_NOT_AVAILABLE = {
  code: 'PROPERTY_NOT_AVAILABLE',
  message:
    'La propiedad ya no está disponible (vendida, arrendada o retirada). No la ofrezcas, no envíes sus fotos ni agendes visitas; dile al cliente que ya no está disponible y ofrece buscar opciones similares.',
} as const

/**
 * la reservada tampoco está disponible, pero la IA debe decir que está RESERVADA (no que se
 * vendió o se retiró): mismo código, otra instrucción.
 */
export const PROPERTY_RESERVED_MESSAGE =
  'La propiedad está reservada. No agendes visitas ni la ofrezcas como disponible y no envíes sus fotos; dile al cliente que está reservada y ofrece buscar opciones similares.'

/** Cuerpo del error para la IA según el estado actual (reservada o no disponible). */
export function propertyNotAvailableError(status?: string | null): {
  code: typeof PROPERTY_NOT_AVAILABLE.code
  message: string
} {
  return status === 'reserved'
    ? { code: PROPERTY_NOT_AVAILABLE.code, message: PROPERTY_RESERVED_MESSAGE }
    : { ...PROPERTY_NOT_AVAILABLE }
}

/** Estado de la propiedad tal como lo ve el asistente: `hidden` si no está publicada. */
export const botPropertyStatus = sql<string>`CASE WHEN ${properties.moderationStatus} <> 'approved' THEN 'hidden' ELSE ${properties.status} END`

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

export const isAvailableStatus = (status: string | null | undefined): boolean =>
  status === AVAILABLE_PROPERTY_STATUS

/**
 * Estado actual de cada propiedad del tenant (id → status). Las que no existen en el tenant
 * (borradas o ajenas) no aparecen en el mapa: para el bot equivalen a "no disponible".
 */
export async function propertyStatuses(
  tx: Tx,
  tenantId: string,
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [...new Set([...ids].filter(isUuid))]
  if (unique.length === 0) return new Map()
  const rows = await tx
    .select({ id: properties.id, status: botPropertyStatus })
    .from(properties)
    .where(and(eq(properties.tenantId, tenantId), inArray(properties.id, unique)))
  return new Map(rows.map((r) => [r.id, r.status]))
}

/** Subconjunto de `ids` que el bot SÍ puede ofrecer ahora mismo. */
export async function availablePropertyIds(
  tx: Tx,
  tenantId: string,
  ids: Iterable<string | null | undefined>,
): Promise<Set<string>> {
  const statuses = await propertyStatuses(tx, tenantId, ids)
  return new Set([...statuses].filter(([, s]) => isAvailableStatus(s)).map(([id]) => id))
}

const URL_RE = /https?:\/\/[^\s<>"')]+|\/media\/[^\s<>"')]+/g
const CATALOG_ID_RE =
  /\/propiedades\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi

/**
 * Propiedades NO disponibles a las que apunta un texto (enlace a su ficha pública o a una de sus
 * fotos/videos). Se usa para advertir —sin bloquear— cuando un asesor responde a mano.
 */
export async function unavailablePropertiesInText(
  tx: Tx,
  tenantId: string,
  text: string,
): Promise<{ id: string; title: string; status: string }[]> {
  const urls = [...text.matchAll(URL_RE)].map((m) => m[0])
  if (urls.length === 0) return []
  const ids = [...text.matchAll(CATALOG_ID_RE)].map((m) => (m[1] ?? '').toLowerCase())
  // Una URL absoluta de medio también puede guardarse relativa (`/media/...`) en la propiedad.
  const variants = [
    ...new Set(
      urls.flatMap((u) => {
        const rel = /^https?:\/\/[^/]+(\/media\/.*)$/.exec(u)?.[1]
        return rel ? [u, rel] : [u]
      }),
    ),
  ]
  const conds: SQL[] = [
    arrayOverlaps(properties.images, variants),
    arrayOverlaps(properties.videos, variants),
  ]
  if (ids.length) conds.push(inArray(properties.id, ids))
  return tx
    .select({ id: properties.id, title: properties.title, status: botPropertyStatus })
    .from(properties)
    .where(
      and(
        eq(properties.tenantId, tenantId),
        ne(botPropertyStatus, AVAILABLE_PROPERTY_STATUS),
        or(...conds),
      ),
    )
    .limit(10)
}

/**
 * Respuesta manual de un asesor: es una persona, así que NUNCA se bloquea. Si el texto
 * enlaza la ficha o la media de una propiedad no disponible, solo se deja advertencia en el log
 * y en el monitor del pipeline (`send_whatsapp` con `warning`). Nunca falla el envío.
 */
export async function warnManualReplyLinks(
  deps: Pick<AppDeps, 'data' | 'logger'>,
  args: { tenantId: string; leadId: string; phone: string; messageId: string; text: string },
): Promise<{ id: string; title: string; status: string }[]> {
  try {
    const found = await deps.data.withTenant(botCtx(args.tenantId), (tx) =>
      unavailablePropertiesInText(tx, args.tenantId, args.text),
    )
    if (found.length === 0) return []
    deps.logger.warn(
      { tenantId: args.tenantId, messageId: args.messageId, properties: found },
      'respuesta manual enlaza propiedades no disponibles (se envía igual)',
    )
    await logStep(deps, {
      tenantId: args.tenantId,
      phone: args.phone,
      leadId: args.leadId,
      step: 'send_whatsapp',
      status: 'ok',
      details: {
        warning: 'manual_reply_links_unavailable_property',
        message_id: args.messageId,
        properties: found,
      },
    })
    return found
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err) }, 'no se pudo revisar la respuesta manual')
    return []
  }
}

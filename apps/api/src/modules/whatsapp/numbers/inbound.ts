import { createHash } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { inboundDedup, whatsappChannels, whatsappNumbers } from '../../../db/schema'
import type { ChannelRow } from '../channels/shared'
import type { NumberRow } from './shared'

/*
 * Reglas del pipeline de entrada que dependen de la bandeja (CANALES-Y-BANDEJA.md §3.3 y §5.4):
 *  - Historial viejo (Evolution): al vincular un WhatsApp con historia, los entrantes con fecha
 *    anterior a `connected_at − 2 min` se ignoran (nunca se responden mensajes viejos de golpe).
 *  - Deduplicación POR NÚMERO: si el número tiene ≥ 2 vías conectadas (coexistencia) o el mensaje
 *    no trae id, el mismo mensaje puede llegar por las dos vías: huella
 *    sha256(número | remitente | segundo | tipo | texto normalizado | mime) en `inbound_dedup`
 *    (`provider = 'wa-number'`), bajo un candado por (número, remitente) y con ±1 s de tolerancia.
 *    El primero que llega se procesa; el otro se registra como `duplicate_route`.
 *  - Modo prueba: el mensaje se guarda (se ve en la bandeja) pero el asistente solo responde a
 *    los celulares de prueba del número.
 */

export const OLD_HISTORY_GRACE_MS = 2 * 60_000

export interface InboundRoute {
  route: ChannelRow
  number: NumberRow | null
  /** Vías conectadas del número (para decidir la deduplicación por número). */
  connectedRoutes: number
}

/** Vía de entrada y su número (rol de sistema, siempre filtrado por el tenant del trabajo). */
export async function inboundRouteOf(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  channelId: string,
): Promise<InboundRoute | null> {
  return deps.data.withSystem(async (tx) => {
    const [route] = await tx
      .select()
      .from(whatsappChannels)
      .where(and(eq(whatsappChannels.id, channelId), eq(whatsappChannels.tenantId, tenantId)))
    if (!route?.numberId) return route ? { route, number: null, connectedRoutes: 1 } : null
    const [number] = await tx
      .select()
      .from(whatsappNumbers)
      .where(eq(whatsappNumbers.id, route.numberId))
    const siblings = await tx
      .select({ status: whatsappChannels.status })
      .from(whatsappChannels)
      .where(eq(whatsappChannels.numberId, route.numberId))
    return {
      route,
      number: number ?? null,
      connectedRoutes: siblings.filter((s) => s.status === 'connected').length,
    }
  })
}

/** ¿Es historial anterior a la vinculación de esta vía Evolution? */
export function isOldHistory(ctx: InboundRoute, timestamp: Date): boolean {
  const since = ctx.route.connectedAt
  if (ctx.route.provider !== 'evolution' || !since) return false
  return timestamp.getTime() < since.getTime() - OLD_HISTORY_GRACE_MS
}

/** El modo prueba retiene la respuesta automática a quien no es celular de prueba. */
export function testModeHolds(ctx: InboundRoute | null, from: string): boolean {
  const n = ctx?.number
  return Boolean(n?.testMode) && !(n?.testContacts ?? []).includes(from)
}

const normalize = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

const fingerprint = (
  numberId: string,
  m: { from: string; type: string; text: string; mime: string },
  second: number,
) =>
  createHash('sha256')
    .update([numberId, m.from, String(second), m.type, normalize(m.text), m.mime].join('|'))
    .digest('hex')

/**
 * ¿Ya llegó este mismo mensaje por otra vía del número? Registra la huella si es el primero.
 * Solo aplica si el número tiene ≥ 2 vías conectadas o el mensaje no trae id del proveedor.
 */
export async function duplicateByNumber(
  deps: Pick<AppDeps, 'data'>,
  ctx: InboundRoute,
  m: {
    tenantId: string
    from: string
    type: string
    text: string
    mime?: string
    timestamp: Date
    messageId: string
  },
): Promise<boolean> {
  const numberId = ctx.number?.id
  if (!numberId || (ctx.connectedRoutes < 2 && m.messageId)) return false
  const second = Math.floor(m.timestamp.getTime() / 1000)
  const base = { from: m.from, type: m.type, text: m.text, mime: m.mime ?? '' }
  const own = fingerprint(numberId, base, second)
  const near = [second - 1, second + 1].map((s) => fingerprint(numberId, base, s))
  return deps.data.withSystem(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`wa_number:${numberId}:${m.from}`}, 0))`,
    )
    const seen = await tx
      .select({ id: inboundDedup.messageId })
      .from(inboundDedup)
      .where(
        and(
          eq(inboundDedup.provider, 'wa-number'),
          inArray(inboundDedup.messageId, [own, ...near]),
        ),
      )
    if (seen.length > 0) return true
    await tx
      .insert(inboundDedup)
      .values({ provider: 'wa-number', messageId: own, tenantId: m.tenantId })
      .onConflictDoNothing()
    return false
  })
}

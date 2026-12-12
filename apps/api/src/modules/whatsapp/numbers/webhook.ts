import { timingSafeEqual } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { rollbackUndeliverable } from '../../inbox/new-chat-rollback'
import { type ChannelRow, decryptCredentials } from '../channels/shared'
import { SEC40_GRACE_MS } from './shared'
import { applyTemplateStatus } from './templates'

/*
 * Reglas de los webhooks de WhatsApp que dependen de la bandeja:
 *  - SEC-40: el webhook de Evolution exige `apikey` = token propio de la instancia (además del
 *    `x-webhook-secret`). Las vías anteriores (sin token) se aceptan sin `apikey` solo durante la
 *    gracia (7 días desde que el relleno creó su número) y el panel las marca "Requiere
 *    reconectar"; después, 401 hasta que se reconecten.
 *  - Una vía DESVINCULADA de Meta/Twilio no entrega mensajes (se responde 200 y se ignoran).
 *  - Meta: estado de plantillas y avisos de calidad del número (cambios distintos de `messages`).
 */

function constantEq(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** ¿La cabecera `apikey` de un webhook de Evolution es válida para esta vía? */
export async function evolutionApikeyOk(
  deps: Pick<AppDeps, 'data' | 'cipher' | 'env' | 'integrations'>,
  row: ChannelRow,
  apikey: string | undefined,
): Promise<boolean> {
  const creds = decryptCredentials(deps, row) ?? {}
  const token = typeof creds.instanceToken === 'string' ? creds.instanceToken : null
  if (token) return Boolean(apikey) && constantEq(apikey ?? '', token)
  // Vía anterior a SEC-40: gracia de 7 días desde la creación de su número (relleno 0302).
  const [n] = row.numberId
    ? await deps.data.withSystem((tx) =>
        tx
          .select({ createdAt: whatsappNumbers.createdAt })
          .from(whatsappNumbers)
          .where(eq(whatsappNumbers.id, row.numberId ?? '')),
      )
    : []
  const now = deps.integrations.clock.now().getTime()
  if (!n || now - n.createdAt.getTime() > SEC40_GRACE_MS) return false
  if (!apikey) return true
  const expected =
    (typeof creds.apiKey === 'string' ? creds.apiKey : null) ?? deps.env.EVOLUTION_API_KEY
  return Boolean(expected) && constantEq(apikey, expected ?? '')
}

/** ¿La vía entrega mensajes? (desvinculada en Meta/Twilio → no). */
export function routeDeliversMessages(row: ChannelRow): boolean {
  return !(row.provider !== 'evolution' && row.status === 'disconnected')
}

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')

/** `phone_number_id` de cada cambio del lote (URL compartida: enrutar a cada vía). */
export function metaPhoneNumberIds(body: unknown): string[] {
  const ids = new Set<string>()
  for (const entry of Array.isArray(asObj(body).entry) ? (asObj(body).entry as unknown[]) : []) {
    for (const ch of Array.isArray(asObj(entry).changes)
      ? (asObj(entry).changes as unknown[])
      : []) {
      const id = asStr(asObj(asObj(asObj(ch).value).metadata).phone_number_id)
      if (/^\d{5,30}$/.test(id)) ids.add(id)
    }
  }
  return [...ids]
}

const QUALITY_OF_EVENT: Record<string, string> = { FLAGGED: 'RED', UNFLAGGED: 'GREEN' }

/**
 * Cambios de estado de Meta para ESTA vía: plantillas (`message_template_status_update`, por
 * WABA) y calidad (`phone_number_quality_update`, por número). Devuelve cuántos aplicó.
 */
export async function applyMetaStatusChanges(
  deps: Pick<AppDeps, 'data' | 'cipher'>,
  row: ChannelRow,
  body: unknown,
): Promise<number> {
  const creds = decryptCredentials(deps, row) ?? {}
  const wabaId = typeof creds.wabaId === 'string' ? creds.wabaId : null
  let applied = 0
  for (const entry of Array.isArray(asObj(body).entry) ? (asObj(body).entry as unknown[]) : []) {
    const entryId = asStr(asObj(entry).id)
    for (const ch of Array.isArray(asObj(entry).changes)
      ? (asObj(entry).changes as unknown[])
      : []) {
      const field = asStr(asObj(ch).field)
      const value = asObj(asObj(ch).value)
      if (field === 'message_template_status_update' && wabaId && entryId === wabaId) {
        const name = asStr(value.message_template_name)
        if (!name) continue
        await applyTemplateStatus(deps, row.id, {
          name,
          event: asStr(value.event),
          reason:
            asStr(value.reason) && asStr(value.reason) !== 'NONE' ? asStr(value.reason) : null,
        })
        applied++
      } else if (field === 'phone_number_quality_update' && wabaId && entryId === wabaId) {
        const quality = QUALITY_OF_EVENT[asStr(value.event).toUpperCase()]
        const display = asStr(value.display_phone_number).replace(/\D/g, '')
        if (!quality || !row.phoneNumber || display !== row.phoneNumber.replace(/\D/g, '')) continue
        await deps.data.withSystem((tx) =>
          tx
            .update(whatsappChannels)
            .set({ qualityRating: quality })
            .where(eq(whatsappChannels.id, row.id)),
        )
        applied++
      }
    }
  }
  // chat nuevo cuyo número resultó sin WhatsApp (131026 en el estado): no deja registro.
  applied += await rollbackUndeliverable(deps, row, body)
  return applied
}

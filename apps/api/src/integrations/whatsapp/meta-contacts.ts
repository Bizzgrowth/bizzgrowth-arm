import { ProviderError } from './types'

/*
 * Bloqueo de usuarios en la WhatsApp Cloud API (Meta). Documentación oficial
 *:
 *  - Bloquear:    POST   /{phone_number_id}/block_users
 *  - Desbloquear: DELETE /{phone_number_id}/block_users
 *    cuerpo { messaging_product: 'whatsapp', block_users: [{ user: '<número>' }] }
 *    respuesta { block_users: { added_users | removed_users, failed_users } }
 *  - Límite: solo se puede bloquear a quien escribió al negocio en las ÚLTIMAS 24 h (si no, va
 *    en `failed_users`); lista de hasta 64.000 números.
 * La Cloud API NO tiene cómo comprobar antes si un número tiene WhatsApp (el antiguo
 * `/contacts` era de la API on-premises): un número sin WhatsApp responde al enviar con el
 * error 131026 ("Message undeliverable"), en la respuesta o en el webhook de estado.
 */

type Json = Record<string, unknown>
type Call = <T = Json>(method: string, path: string, json?: unknown) => Promise<T>

const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})

/** Código de error de Meta que significa "el número no tiene WhatsApp / no se puede entregar". */
export const META_UNDELIVERABLE_CODE = 131026

/** Código de Meta dentro del mensaje de un `ProviderError` (`Meta 400 (#131026): …`). */
export function metaErrorCode(err: unknown): number | null {
  if (!(err instanceof Error)) return null
  const m = /\(#(\d+)\)/.exec(err.message)
  return m?.[1] ? Number(m[1]) : null
}

export async function setMetaBlocked(
  call: Call,
  phoneNumberId: string,
  user: string,
  blocked: boolean,
): Promise<void> {
  const body = asObj(
    await call<unknown>(blocked ? 'POST' : 'DELETE', `/${phoneNumberId}/block_users`, {
      messaging_product: 'whatsapp',
      block_users: [{ user }],
    }),
  )
  const result = asObj(body.block_users)
  const failed = Array.isArray(result.failed_users) ? result.failed_users : []
  if (failed.length > 0) {
    const first = asObj(failed[0])
    const detail = String(asObj(first.errors ?? first).message ?? first.message ?? 'rechazado')
    throw new ProviderError('upstream', `Meta no aplicó el bloqueo: ${detail.slice(0, 200)}`)
  }
}

import type { InboundCall } from './types'

/*
 * LLAMADAS que entran a la línea por QR (Evolution API 2.3.x / Baileys). Verificado en el
 * código de Evolution (`whatsapp.baileys.service.ts`, evento `call`): la línea por QR NO puede
 * contestar con audio (solo detectar la llamada y rechazarla); el audio solo con el servicio externo
 * «wavoip», que no se usa. Por eso:
 *   - Webhook `CALL`: el objeto `call` de Baileys (`id`, `from`, `status` = offer | ringing |
 *     timeout | reject | accept | terminate, `isGroup`, `isVideo`).
 *   - Rechazo: ajuste de la instancia `rejectCall` (POST /settings/set/{instancia}; no hay un
 *     endpoint para rechazar UNA llamada). `msgCall` queda vacío: el mensaje a una persona del
 *     equipo lo envía la API (a quien no es del equipo no se le escribe nada).
 * Las llamadas por la API OFICIAL al número del copiloto las atiende ElevenLabs (COPILOTO.md §9).
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown) => (typeof v === 'string' ? v : '')

/** Llamadas del webhook `CALL` (solo las que traen id y quién llama). */
export function evolutionCalls(items: Json[]): InboundCall[] {
  return items.flatMap((raw) => {
    const d = asObj(raw)
    const id = asStr(d.id)
    const from = asStr(d.from) || asStr(d.chatId)
    if (!id || !from) return []
    return [
      {
        id,
        from,
        status: asStr(d.status) || 'offer',
        isGroup: d.isGroup === true,
        isVideo: d.isVideo === true,
      },
    ]
  })
}

/** Campos de los ajustes de la instancia que se conservan al cambiar solo `rejectCall`. */
const KEEP = [
  'groupsIgnore',
  'alwaysOnline',
  'readMessages',
  'readStatus',
  'syncFullHistory',
] as const

/**
 * Enciende o apaga el rechazo de llamadas de la instancia sin tocar sus demás ajustes (se leen
 * antes: `/settings/set` reemplaza todos). `msgCall` vacío: Evolution no responde nada.
 */
export async function setEvolutionCallRejection(
  call: <T = Json>(method: string, path: string, json?: unknown) => Promise<T>,
  inst: string,
  reject: boolean,
): Promise<void> {
  const current = asObj(await call('GET', `/settings/find/${inst}`))
  const keep: Json = {}
  for (const k of KEEP) keep[k] = current[k] === true
  await call('POST', `/settings/set/${inst}`, { ...keep, rejectCall: reject, msgCall: '' })
}

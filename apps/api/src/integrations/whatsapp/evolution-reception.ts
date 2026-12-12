import type { ParsedWebhook } from './types'

/*
 * ¿Este webhook de Evolution PRUEBA que WhatsApp le está entregando cosas a la sesión?
 *
 * Sí: un mensaje de otra persona (`MESSAGES_UPSERT` con `fromMe = false`), una confirmación de
 * WhatsApp (`MESSAGES_UPDATE`: servidor, entregado, leído, reproducido o borrado), la presencia de
 * un contacto (`PRESENCE_UPDATE`) o una edición/borrado que hizo el cliente.
 * No: `SEND_MESSAGE` (Evolution lo emite solo al enviar, aunque la recepción esté muerta),
 * `CONNECTION_UPDATE`/`QRCODE_UPDATED` (estado local de la sesión) y los ecos propios
 * (`fromMe = true`: un envío de la API puede volver como upsert sin pasar por WhatsApp).
 *
 * En una falla real, la sesión figuraba `open`, enviaba y no llegaba NINGUNO de estos.
 */

const eventOf = (body: unknown): string => {
  const raw = body && typeof body === 'object' ? (body as Record<string, unknown>).event : null
  return typeof raw === 'string' ? raw.toLowerCase().replaceAll('_', '.') : ''
}

export function evolutionReceptionEvidence(body: unknown, parsed: ParsedWebhook): boolean {
  const event = eventOf(body)
  if (event === 'messages.upsert') {
    if (parsed.messages.some((m) => !m.fromMe)) return true
    // Reacción, edición o borrado del cliente dentro del upsert.
    return (parsed.updates ?? []).some((u) => u.kind !== 'status' && !u.fromMe)
  }
  if (event === 'messages.update') return (parsed.updates ?? []).length > 0
  if (event === 'messages.delete' || event === 'messages.edited') {
    return (parsed.updates ?? []).some((u) => u.kind !== 'status' && !u.fromMe)
  }
  if (event === 'presence.update') return (parsed.presence ?? []).length > 0
  return false
}

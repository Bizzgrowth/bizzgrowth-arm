import type { InboxItem } from '@inmobiliaria/contracts'

/*
 * El estado de entrega de la fila (✓ enviado, ✓✓ entregado, ✓✓ azul leído) NUNCA
 * retrocede en la caché de la lista. Las filas llegan por varias vías que pueden cruzarse
 * (tiempo real agrupado, «marcar leído» optimista con la fila que tenía el chat abierto,
 * respuestas de acciones): una respuesta más vieja no debe volver «leído» a «entregado».
 * Misma regla que la API (`nextDelivery` en `inbox-messages/updates.ts`).
 */

const RANK: Record<string, number> = { pending: 0, failed: 0, sent: 1, delivered: 2, read: 3 }

/** Estado que queda al recibir `next` sobre `prev` (del MISMO mensaje). */
export function forwardDelivery(prev: string | null, next: string | null): string | null {
  if (!prev || prev === next) return next
  if (!next) return prev
  // Fallido solo antes de entregarse; un reintento (fallido → pendiente) sí avanza.
  if (next === 'failed') return (RANK[prev] ?? 0) < 2 ? 'failed' : prev
  if (prev === 'failed') return next
  return (RANK[next] ?? 0) >= (RANK[prev] ?? 0) ? next : prev
}

/**
 * Si `next` trae el MISMO último mensaje que `prev` (misma hora y autor) con un estado de entrega
 * anterior, conserva el más avanzado. Un mensaje distinto (más nuevo) se toma tal cual.
 */
export function keepDeliveryForward(prev: InboxItem | undefined, next: InboxItem): InboxItem {
  const a = prev?.lastMessage
  const b = next.lastMessage
  if (!a || !b || a.at !== b.at || a.role !== b.role) return next
  const status = forwardDelivery(a.deliveryStatus, b.deliveryStatus)
  return status === b.deliveryStatus
    ? next
    : { ...next, lastMessage: { ...b, deliveryStatus: status } }
}

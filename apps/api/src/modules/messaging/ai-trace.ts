import { sql } from 'drizzle-orm'
import { messages } from '../../db/schema'
import { menuTraceText } from './menus/resolve'

/*
 * lo que el asistente de IA lee de un mensaje editado o borrado. El texto se conserva en el
 * CRM (trazabilidad) y la IA lo ve MARCADO para entender el contexto (p. ej. «quiero el de 3
 * habitaciones» editado a «el de 2»): vale lo último, y lo borrado no se le recuerda al cliente
 * salvo que sea necesario (regla del prompt, `apps/ai/agent/assistant/core.py`). La IA no tiene
 * herramientas para editar ni borrar mensajes (lista blanca de la pasarela).
 */

/** Columnas extra de las consultas del historial (misma forma en ventana, resumen y búsqueda). */
export const aiTraceColumns = {
  deletedAt: messages.deletedAt,
  deletedVia: messages.deletedVia,
  editedAt: messages.editedAt,
  // menú ofrecido / opción elegida (la IA lo lee como una marca al final del texto).
  details: messages.details,
  // Calificada a mano: dentro de un select, Drizzle escribe la columna sin la tabla (`"id"`) y la
  // subconsulta la resolvería contra `message_revisions`.
  previous: sql<string | null>`(select r.content from public.message_revisions r
    where r.message_id = "messages"."id" and r.action = 'edit'
    order by r.created_at desc limit 1)`,
}

export interface AiTraceFields {
  role: string
  content: string
  deletedAt: Date | null
  deletedVia: string | null
  editedAt: Date | null
  previous: string | null
  details?: unknown
}

const MAX_QUOTE = 300
const quote = (t: string) => {
  const one = t.replace(/\s+/g, ' ').trim()
  return `"${one.length > MAX_QUOTE ? `${one.slice(0, MAX_QUOTE)}…` : one}"`
}

/** Texto del mensaje para la IA, con la marca de borrado o edición. */
export function aiTextOf(m: AiTraceFields): string {
  if (m.deletedAt) {
    if (m.role === 'user' || m.deletedVia === 'customer') {
      return `[el cliente borró este mensaje; decía: ${quote(m.content)}]`
    }
    return `[el equipo borró este mensaje y el cliente ya no lo ve; decía: ${quote(m.content)}]`
  }
  if (m.editedAt && m.previous !== null && m.previous !== m.content) {
    return `${m.content} [editado; antes decía: ${quote(m.previous)}]${menuTraceText(m.details)}`
  }
  return `${m.content}${menuTraceText(m.details)}`
}

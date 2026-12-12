import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { messages } from '../../../db/schema'

/*
 * Regla del Empleado IA: `pausar_conversacion` NUNCA en el primer turno.
 *
 * Una corrida de prueba pausó a un cliente molesto en su primer mensaje: no recibió nada y nadie
 * le contestó. Quien escribe por primera vez —aunque llegue molesto, confundido o con un mensaje
 * raro— es un cliente real hasta que se demuestre lo contrario; un bot ajeno, el abuso o el
 * jailbreak insistente se reconocen por la REPETICIÓN, y eso exige al menos una respuesta previa.
 *
 * La API lo garantiza (determinista, no depende del prompt): si en ESTA conversación todavía no
 * salió ninguna respuesta (mensaje `assistant` no borrado: del asistente o de una persona del
 * equipo), la pausa se rechaza con 409 y la instrucción para la IA. Cubre la ráfaga del primer
 * turno (varios mensajes del cliente juntos siguen siendo «primer turno»).
 *
 * El spam (`reason: 'spam'`) no pasa por aquí: tiene su propia validación (`messaging/spam/agent.ts`)
 * y el phishing sí se marca en el primer mensaje. El modo prueba tampoco (su conversación es
 * ficticia y no tiene historial en la base): ahí la pausa se simula como antes.
 */

/** Lo que lee la IA cuando la API rechaza la pausa en el primer turno (instrucción, sin datos internos). */
export const PAUSE_FIRST_TURN_TEXT =
  'No se pausa en el primer mensaje: quien escribe por primera vez se atiende como cliente real ' +
  '(si es publicidad o spam evidente, usa marcar_spam). Atiéndelo: si está molesto, discúlpate ' +
  'primero y ayúdalo con lo que pide (o escálalo a un asesor); si no se entiende, pregúntale con ' +
  'amabilidad en qué inmueble está interesado.'

/** `true` si la conversación todavía no tiene ninguna respuesta (es el primer turno del cliente). */
export async function isFirstTurn(tx: Tx, tenantId: string, conversationId: string) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .where(
      and(
        eq(messages.tenantId, tenantId),
        eq(messages.conversationId, conversationId),
        eq(messages.role, 'assistant'),
        isNull(messages.deletedAt),
      ),
    )
  return (row?.n ?? 0) === 0
}

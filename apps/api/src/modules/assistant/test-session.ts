import { randomUUID } from 'node:crypto'

/*
 * Sesiones del chat de prueba (módulo del asistente y monitor): viven en la memoria del proceso
 * por inmobiliaria + clave (el admin en el módulo, el teléfono de prueba en el monitor), máximo
 * 60 mensajes, y expiran a la hora sin uso. NO se guarda nada en el CRM. Cada sesión tiene su
 * lead y conversación FICTICIOS (UUID aleatorios que no existen en la base, SEC-27): en modo
 * prueba la pasarela los crea dentro de la transacción que se deshace (bot-gateway/test-mode.ts).
 */

export interface TestSession {
  messages: { role: 'user' | 'assistant'; content: string; created_at: string }[]
  shownPropertyIds: string[]
  shownProperties: { id: string; title: string }[]
  mediaSent: string[]
  /** Perfil del cliente de prueba (memoria): lo edita el panel y lo actualiza la IA. */
  profile: Record<string, unknown>
  /** Ya se mostró el aviso de privacidad en esta sesión. */
  noticeShown: boolean
  fakeLeadId: string
  fakeConversationId: string
  /** Teléfono del turno de prueba (`+test_…`; nunca un número real). */
  phone: string
  /** voz fija de esta sesión de prueba (modo «una voz por chat»). */
  voiceId?: string
  touchedAt: number
}

export const TEST_SESSION_MAX_MESSAGES = 60
const TTL_MS = 60 * 60_000
const MAX_SESSIONS = 2000
const sessions = new Map<string, TestSession>()

const keyOf = (tenantId: string, key: string) => `${tenantId}:${key}`

export function testSession(
  tenantId: string,
  key: string,
  phone: string,
  now: number,
): TestSession {
  for (const [k, s] of sessions) if (now - s.touchedAt > TTL_MS) sessions.delete(k)
  const id = keyOf(tenantId, key)
  let s = sessions.get(id)
  if (!s) {
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = sessions.keys().next().value
      if (oldest !== undefined) sessions.delete(oldest)
    }
    s = {
      messages: [],
      shownPropertyIds: [],
      shownProperties: [],
      mediaSent: [],
      profile: {},
      noticeShown: false,
      fakeLeadId: randomUUID(),
      fakeConversationId: randomUUID(),
      phone,
      touchedAt: now,
    }
    sessions.set(id, s)
  }
  s.touchedAt = now
  return s
}

export function resetTestSession(tenantId: string, key: string): void {
  sessions.delete(keyOf(tenantId, key))
}

/**
 * Guarda el intercambio y recorta al máximo. sin respuesta (`assistant = null`) solo queda
 * el mensaje del cliente, como en producción (nada del Empleado IA entra al historial).
 */
export function pushExchange(
  s: TestSession,
  user: string,
  assistant: string | null,
  at: string,
): void {
  s.messages.push({ role: 'user', content: user, created_at: at })
  if (assistant !== null) s.messages.push({ role: 'assistant', content: assistant, created_at: at })
  if (s.messages.length > TEST_SESSION_MAX_MESSAGES) {
    s.messages.splice(0, s.messages.length - TEST_SESSION_MAX_MESSAGES)
  }
}

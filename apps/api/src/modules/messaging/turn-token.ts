import { createHmac, timingSafeEqual } from 'node:crypto'

/*
 * Credencial de UN turno del asistente (`X-Bot-Turn`).
 *
 * La API la firma al armar `/agent/run` con el tenant, el lead, la conversación y el teléfono
 * del turno en curso; el servicio de IA la reenvía tal cual a la pasarela y la pasarela deriva
 * de ella el alcance de toda lectura de historial/contexto. El modelo nunca la ve ni elige
 * ningún identificador: no puede pedir el chat de otro lead aunque se lo ordenen.
 *
 * Firma HMAC-SHA256 con una clave derivada de `APP_ENCRYPTION_KEY` (el servicio de IA no la
 * conoce, así que tampoco puede fabricar credenciales para otro lead). Vida corta (15 min).
 *
 * (ASISTENTE-CONFIGURABLE.md §10–§11): además lleva
 *  - `deadline` (epoch ms): el momento en que la API deja de esperar a la IA. Pasado ese plazo la
 *    pasarela rechaza toda ESCRITURA con 409 `TURN_EXPIRED` (sin efectos): la IA ya no puede
 *    crear una cita que el cliente nunca verá confirmada;
 *  - `mode: 'test'` (chat de prueba del módulo): la pasarela ejecuta lecturas y escrituras dentro
 *    de una transacción que se deshace y responde `simulated: true` (bot-gateway/test-mode.ts).
 * Credenciales anteriores sin esos campos = modo `live` sin plazo propio (solo `exp`).
 */

export interface TurnScope {
  tenantId: string
  leadId: string
  conversationId: string
  phone: string
  /** Vencimiento en segundos epoch. */
  exp: number
  /** `live` (producción) o `test` (chat de prueba: efectos simulados y deshechos). */
  mode: TurnMode
  /** Plazo de la API para el turno (epoch ms): escrituras después → 409 `TURN_EXPIRED`. */
  deadline: number | null
}

export const TURN_MODES = ['live', 'test'] as const
export type TurnMode = (typeof TURN_MODES)[number]

/** Lo que se firma: el alcance, y opcionalmente el modo y el plazo del turno. */
export type TurnScopeInput = Omit<TurnScope, 'exp' | 'mode' | 'deadline'> & {
  mode?: TurnMode
  deadline?: number | null
}

const PREFIX = 'bt1'
export const TURN_TOKEN_TTL_SECONDS = 15 * 60

const deriveKey = (secret: string) =>
  createHmac('sha256', secret).update('inmobiliaria:bot-turn:v1').digest()

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString('base64url')

function sign(secret: string, payload: string): string {
  return b64(createHmac('sha256', deriveKey(secret)).update(`${PREFIX}.${payload}`).digest())
}

export function mintTurnToken(
  secret: string,
  scope: TurnScopeInput,
  now: Date,
  ttlSeconds = TURN_TOKEN_TTL_SECONDS,
): string {
  const body: TurnScope = {
    ...scope,
    exp: Math.floor(now.getTime() / 1000) + ttlSeconds,
    mode: scope.mode ?? 'live',
    deadline: scope.deadline ?? null,
  }
  const payload = b64(JSON.stringify(body))
  return `${PREFIX}.${payload}.${sign(secret, payload)}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Alcance del turno si la credencial es auténtica y vigente; si no, `null`. */
export function verifyTurnToken(secret: string, token: string, now: Date): TurnScope | null {
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== PREFIX) return null
  const [, payload = '', mac = ''] = parts
  const expected = Buffer.from(sign(secret, payload))
  const given = Buffer.from(mac)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null
  let scope: unknown
  try {
    scope = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!scope || typeof scope !== 'object') return null
  const s = scope as Record<string, unknown>
  if (
    typeof s.tenantId !== 'string' ||
    !UUID.test(s.tenantId) ||
    typeof s.leadId !== 'string' ||
    !UUID.test(s.leadId) ||
    typeof s.conversationId !== 'string' ||
    !UUID.test(s.conversationId) ||
    typeof s.phone !== 'string' ||
    typeof s.exp !== 'number' ||
    (s.mode !== undefined && !TURN_MODES.includes(s.mode as TurnMode)) ||
    (s.deadline !== undefined && s.deadline !== null && typeof s.deadline !== 'number')
  ) {
    return null
  }
  if (s.exp * 1000 < now.getTime()) return null
  return {
    tenantId: s.tenantId,
    leadId: s.leadId,
    conversationId: s.conversationId,
    phone: s.phone,
    exp: s.exp,
    mode: (s.mode as TurnMode | undefined) ?? 'live',
    deadline: typeof s.deadline === 'number' ? s.deadline : null,
  }
}

/** ¿Venció el plazo del turno? (sin plazo propio: nunca; `exp` lo controla la verificación). */
export function turnExpired(scope: Pick<TurnScope, 'deadline'>, now: Date): boolean {
  return scope.deadline !== null && now.getTime() > scope.deadline
}

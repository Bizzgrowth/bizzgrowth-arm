import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import { ProviderError } from '../../integrations/whatsapp'
import { AppError } from '../../lib/errors'
import type { PipelineDeps } from '../messaging/pipeline/shared'
import { logStep } from '../messaging/store'

/*
 * ERRORES DEL COPILOTO: ninguno «volando». Cada falla tiene un CÓDIGO propio que queda en
 * el monitor (`copilot_error`, con contexto sin datos sensibles) y en el log estructurado, y la
 * persona autorizada recibe un mensaje claro de qué falló y qué puede hacer (nunca detalles
 * internos ni trazas). Lo inesperado: mensaje genérico con un id de correlación para buscarlo.
 * El único silencio es el descarte por acceso (gate.ts).
 */

export const COPILOT_ERROR_CODES = [
  /** Dato que no pasa la validación del panel (Zod / reglas del servicio). */
  'validation',
  /** No se encontró el apartamento, cliente, escalación… (o no es de esta inmobiliaria). */
  'not_found',
  /** Lo pedido no se hace por WhatsApp (fotos por id, propietario por id…): en la plataforma. */
  'not_supported',
  /** La persona no tiene el nivel o el usuario del equipo vinculado que la acción exige. */
  'permission',
  /** La propuesta venció (10 min) o ya estaba resuelta. */
  'expired',
  /** El estado cambió entre la propuesta y el SÍ (p. ej. otra persona tomó el chat). */
  'conflict',
  /**
   * el horario de la cita no se puede (ocupado, fuera de la agenda o de la disponibilidad
   * del propietario, festivo…): el mensaje trae los horarios libres más cercanos.
   */
  'slot_unavailable',
  /** Auditoría M6: tope de pedidos al copiloto en 24 h (por persona o por inmobiliaria). */
  'daily_limit',
  /** Auditoría M7: el plan o la suscripción no permiten crear (402 del panel). */
  'plan_limit',
  /** Ventana de 24 h cerrada (WhatsApp) para escribirle al cliente. */
  'window_closed',
  /** Fuera de la franja de la Ley 2300 para un mensaje que no es respuesta. */
  'contact_hours',
  /** La IA no respondió (caída, sin saldo, plazo). */
  'ai_unavailable',
  /** el buscador propio (SearXNG) no está configurado o no respondió. */
  'search_unavailable',
  /** La IA respondió algo que no sirve (JSON inválido, referencias inventadas). */
  'ai_invalid',
  /** WhatsApp (Evolution) no envió la respuesta o una foto. */
  'send_failed',
  /** No se pudo descargar una foto de WhatsApp. */
  'photo_download_failed',
  /** El sistema rechazó una foto (formato o tamaño) o no se pudo procesar. */
  'photo_rejected',
  /** La moderación del servicio `media` marcó la foto como inadecuada (no se publica). */
  'photo_moderated',
  /** el video para estados no se pudo armar, encolar o enviar (servicio `media`). */
  'video_failed',
  /** Falla no prevista: mensaje genérico + id de correlación. */
  'unexpected',
] as const
export type CopilotErrorCode = (typeof COPILOT_ERROR_CODES)[number]

export interface CopilotFailure {
  code: CopilotErrorCode
  /** Mensaje para la persona (sin detalles internos). */
  message: string
  /** Id para buscar el registro completo (solo en lo inesperado). */
  ref?: string
}

const issues = (list: { message: string; path?: PropertyKey[] }[]) =>
  list
    .slice(0, 3)
    .map((i) => i.message)
    .join('; ')

const MAX_ALTERNATIVES = 5

/** 409 de la agenda (SLOT_TAKEN / SLOT_UNAVAILABLE o fuera del horario del propietario). */
function slotFailure(err: AppError): CopilotFailure | null {
  const d = (err.details ?? {}) as {
    alternatives?: { label?: string }[]
    availableSlots?: { day?: string; start?: string; end?: string }[]
  }
  if (err.code === 'SLOT_TAKEN' || err.code === 'SLOT_UNAVAILABLE') {
    const alt = (d.alternatives ?? []).slice(0, MAX_ALTERNATIVES).map((a) => `• ${a.label}`)
    return {
      code: 'slot_unavailable',
      message: alt.length
        ? `${err.message}. Horarios libres más cercanos:\n${alt.join('\n')}`
        : `${err.message}. No encontré horarios libres cercanos: revisa la agenda en la plataforma.`,
    }
  }
  if (err.code === 'CONFLICT' && Array.isArray(d.availableSlots)) {
    const slots = d.availableSlots.map((x) => `• ${x.day} ${x.start}–${x.end}`)
    return {
      code: 'slot_unavailable',
      message: `${err.message}. Sus franjas:\n${slots.join('\n')}`,
    }
  }
  return null
}

/** Error de un servicio → código y mensaje para el chat. */
export function describeError(err: unknown): CopilotFailure {
  if (err instanceof ZodError) return { code: 'validation', message: issues(err.issues) }
  if (err instanceof AppError) {
    const details = Array.isArray(err.details) ? (err.details as { message: string }[]) : null
    if (err.code === 'VALIDATION_ERROR') {
      return { code: 'validation', message: details?.length ? issues(details) : err.message }
    }
    if (err.code === 'NOT_FOUND') return { code: 'not_found', message: err.message }
    if (err.code === 'FORBIDDEN') return { code: 'permission', message: err.message }
    if (String(err.code) === 'WINDOW_CLOSED') return { code: 'window_closed', message: err.message }
    if ((err.details as { copilot?: string } | undefined)?.copilot === 'contact_hours') {
      return { code: 'contact_hours', message: err.message }
    }
    if (err.status === 415 || err.status === 413) {
      return { code: 'photo_rejected', message: err.message }
    }
    if (err.status === 402) return { code: 'plan_limit', message: err.message }
    const slot = slotFailure(err)
    if (slot) return slot
    if (err.status === 409) return { code: 'conflict', message: err.message }
    return { code: 'validation', message: err.message }
  }
  if (err instanceof ProviderError) {
    return {
      code: 'send_failed',
      message: 'WhatsApp no respondió (la línea puede estar desconectada).',
    }
  }
  return {
    code: 'unexpected',
    message: 'algo falló de mi lado',
    ref: randomUUID().slice(0, 8),
  }
}

/** Registra la falla (monitor + log). Devuelve el texto para la persona. */
export async function reportFailure(
  deps: Pick<PipelineDeps, 'data' | 'logger'>,
  tenantId: string,
  failure: CopilotFailure,
  context: Record<string, unknown> = {},
  err?: unknown,
): Promise<string> {
  const level = failure.code === 'unexpected' ? 'error' : 'warn'
  deps.logger[level](
    {
      copilot: true,
      code: failure.code,
      ref: failure.ref,
      tenantId,
      ...context,
      ...(err ? { err: err instanceof Error ? (err.stack ?? err.message) : String(err) } : {}),
    },
    'copiloto: falla',
  )
  await logStep(deps, {
    tenantId,
    step: 'copilot_error',
    status: 'error',
    details: { code: failure.code, ...(failure.ref ? { ref: failure.ref } : {}), ...context },
  })
  return failure.code === 'unexpected'
    ? `Algo falló de mi lado y no hice nada (ref. ${failure.ref}). Inténtalo de nuevo; si sigue, avísale al administrador con esa referencia.`
    : failure.message
}

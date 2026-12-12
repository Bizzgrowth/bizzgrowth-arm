import { and, eq, isNull, lt, or } from 'drizzle-orm'
import { assistantVoice } from '../../db/schema'
import type { ElevenLabsErrorCode } from '../../integrations/elevenlabs/client'
import { type AlertDeps, deliverAlert } from '../ai-alerts/deliver'
import { asEmail } from '../ai-alerts/messages'
import { botCtx, tenantInfo } from '../messaging/store'

/*
 * Aviso al equipo cuando la voz falla (sin saldo, clave inválida…): UNO por día y por
 * inmobiliaria (`assistant_voice.last_failure_alert_on`, día en su zona horaria), a los destinos
 * con el tema «fallas de la IA». Al cliente no se le avisa: recibe el texto normal.
 */

const REASONS: Record<ElevenLabsErrorCode, string> = {
  no_credits:
    'Tu cuenta de ElevenLabs se quedó sin créditos. Mientras tanto el Empleado IA responde por texto.',
  invalid_key:
    'La clave de ElevenLabs ya no es válida. Mientras tanto el Empleado IA responde por texto.',
  no_permission:
    'La clave de ElevenLabs no tiene los permisos necesarios. Mientras tanto el Empleado IA responde por texto.',
  rate_limited:
    'ElevenLabs está limitando las solicitudes. Mientras tanto el Empleado IA responde por texto.',
  unavailable: 'ElevenLabs no está respondiendo. Mientras tanto el Empleado IA responde por texto.',
  rejected:
    'ElevenLabs rechazó una solicitud de voz. Mientras tanto el Empleado IA responde por texto.',
}

export async function reportVoiceFailure(
  deps: AlertDeps,
  tenantId: string,
  code: ElevenLabsErrorCode,
): Promise<boolean> {
  try {
    const info = await deps.data.withTenant(botCtx(tenantId), (tx) => tenantInfo(tx, tenantId))
    const tz = info?.settings.timezone ?? 'America/Bogota'
    const today = new Date().toLocaleDateString('en-CA', { timeZone: tz })
    const claimed = await deps.data.withTenant(botCtx(tenantId), (tx) =>
      tx
        .update(assistantVoice)
        .set({ lastFailureAlertOn: today })
        .where(
          and(
            eq(assistantVoice.tenantId, tenantId),
            or(
              isNull(assistantVoice.lastFailureAlertOn),
              lt(assistantVoice.lastFailureAlertOn, today),
            ),
          ),
        )
        .returning({ id: assistantVoice.id }),
    )
    if (claimed.length === 0) return false
    const name = info?.name ?? 'tu inmobiliaria'
    const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/asistente`
    await deliverAlert(
      deps,
      tenantId,
      asEmail(
        `Las respuestas por voz de ${name} no funcionaron`,
        [`🎙️ Las respuestas por voz del Empleado IA de ${name} no funcionaron.`, REASONS[code]],
        link,
        'Revisar la voz del Empleado IA',
        'Aviso automático de la plataforma (uno por día). Los clientes recibieron el mensaje por texto.',
      ),
      'voice_failure',
    )
    return true
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo avisar de la falla de voz')
    return false
  }
}

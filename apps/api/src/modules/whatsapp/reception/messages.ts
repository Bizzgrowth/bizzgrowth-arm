import { type AlertMessage, asEmail } from '../../ai-alerts/messages'
import { localParts, safeTimezone } from '../../appointments/rules'

/*
 * textos de los avisos de la vigilancia de recepción. Cortos y accionables, sin datos de
 * clientes. Las horas van en la zona horaria de la inmobiliaria (con la fecha si no es de hoy).
 * El mismo texto va por WhatsApp (en este fallo enviar SÍ funciona) y por correo.
 */

const OUTRO = 'Aviso automático de la vigilancia de WhatsApp. A los clientes no se les envió nada.'

/** «14:05» o, si no es del mismo día que `now`, «28/11 23:07». */
export function clockLabel(d: Date, now: Date, tz: string): string {
  const zone = safeTimezone(tz)
  const p = localParts(d, zone)
  if (p.ymd === localParts(now, zone).ymd) return p.hhmm
  const [, month, day] = p.ymd.split('-')
  return `${day}/${month} ${p.hhmm}`
}

export function settingsLink(publicAppUrl: string): string {
  return `${publicAppUrl.replace(/\/+$/, '')}/conectores?tab=channels`
}

/** «Bizzgrowth ARM (+573000000001)» o solo el nombre si aún no hay número. */
export function lineLabel(name: string, phone: string | null): string {
  return phone ? `${name} (${phone})` : name
}

export function receptionLostMessage(a: {
  line: string
  since: Date
  now: Date
  timezone: string
  link: string
}): AlertMessage {
  const since = clockLabel(a.since, a.now, a.timezone)
  return asEmail(
    `La línea ${a.line} envía pero no recibe`,
    [
      `⚠️ La línea ${a.line} envía pero no recibe desde las ${since}.`,
      'No llegan mensajes de los clientes ni confirmaciones de entrega. Se intentó reiniciar sin éxito.',
      'Solución: vuelve a vincular el QR en Conectores › Canales.',
    ],
    a.link,
    'Abrir Conectores › Canales',
    OUTRO,
  )
}

export function receptionRecoveredMessage(a: {
  line: string
  since: Date
  now: Date
  timezone: string
  link: string
}): AlertMessage {
  return asEmail(
    `La línea ${a.line} volvió a recibir`,
    [
      `✅ La línea ${a.line} volvió a recibir (${clockLabel(a.now, a.now, a.timezone)}).`,
      `Estuvo sin recepción desde las ${clockLabel(a.since, a.now, a.timezone)}. WhatsApp no reenvía lo que no llegó en ese lapso: revisa la Bandeja y escribe a quien haya quedado sin respuesta.`,
    ],
    a.link,
    'Abrir la Bandeja',
    OUTRO,
  )
}

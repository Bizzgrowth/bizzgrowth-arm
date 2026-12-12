import { AI_ALERT_TOPIC_LABELS, type AiAlertTopic } from '@inmobiliaria/contracts'
import { renderEmailLayout } from '../../integrations/email/templates'
import { localParts, safeTimezone } from '../appointments/rules'

/*
 * Textos de los avisos «la IA no pudo responder»: cortos, claros y sin datos del
 * cliente, claves ni trazas. El mismo texto va por WhatsApp y, con el diseño de la casa, por
 * correo. Las horas van en la zona horaria de la inmobiliaria.
 */

export interface AlertMessage {
  subject: string
  text: string
  html: string
}

const hhmm = (d: Date, tz: string) => localParts(d, safeTimezone(tz)).hhmm
const mensajes = (n: number) => (n === 1 ? '1 mensaje' : `${n} mensajes`)

/** Mismo texto por WhatsApp y, con el diseño de la casa, por correo (). */
export function asEmail(
  subject: string,
  lines: string[],
  link: string,
  cta: string,
  outro = 'Aviso automático de la plataforma. Al cliente no se le envió ningún mensaje.',
): AlertMessage {
  const [title = subject, ...rest] = lines
  const { html } = renderEmailLayout({
    title,
    intro: rest,
    cta: { label: cta, href: link },
    outro: [outro],
  })
  return { subject, text: [...lines, `${cta}: ${link}`].join('\n'), html }
}

export function inboxLink(publicAppUrl: string): string {
  return `${publicAppUrl.replace(/\/+$/, '')}/bandeja`
}

export function failureMessage(a: {
  tenantName: string
  timezone: string
  count: number
  from: Date
  to: Date
  reason: string
  link: string
}): AlertMessage {
  const from = hhmm(a.from, a.timezone)
  const to = hhmm(a.to, a.timezone)
  const when = from === to ? from : `${from}–${to}`
  return asEmail(
    `La IA de ${a.tenantName} no respondió ${mensajes(a.count)}`,
    [
      `⚠️ La IA de ${a.tenantName} no respondió ${mensajes(a.count)} (${when}).`,
      ...a.reason.split('\n'),
    ],
    a.link,
    'Atiéndelos en la Bandeja',
  )
}

export function recoveryMessage(a: {
  tenantName: string
  timezone: string
  total: number
  since: Date
  at: Date
  link: string
}): AlertMessage {
  return asEmail(
    `La IA de ${a.tenantName} volvió a responder`,
    [
      `✅ La IA de ${a.tenantName} volvió a responder (${hhmm(a.at, a.timezone)}).`,
      `Desde las ${hhmm(a.since, a.timezone)} quedaron ${mensajes(a.total)} sin respuesta.`,
    ],
    a.link,
    'Revísalos en la Bandeja',
  )
}

/** dice QUÉ avisos llegarán a ese destino (los temas que tiene marcados). */
export function testMessage(owner: string, link: string, topics: string[]): AlertMessage {
  const list = topics.map((t) => AI_ALERT_TOPIC_LABELS[t as AiAlertTopic] ?? t)
  const what =
    list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : (list[0] ?? '')
  return asEmail(
    'Prueba de los avisos al equipo',
    [
      `🔔 Prueba de los avisos del Empleado IA (${owner}).`,
      `Aquí te llegarán los avisos de: ${what}.`,
    ],
    link,
    'Abrir la Bandeja',
  )
}

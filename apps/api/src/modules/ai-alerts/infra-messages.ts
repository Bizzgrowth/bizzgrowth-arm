import type { InfraLevel } from '@inmobiliaria/contracts'
import { type AlertMessage, asEmail } from './messages'

/*
 * Textos de los avisos del servidor: cortos y sin datos de clientes ni claves. El mismo
 * texto va por WhatsApp y, con el diseño de la casa, por correo (`asEmail`).
 */

interface Item {
  summary: string
  level: InfraLevel
}

const MAX_LINES = 12
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function bullets(items: string[]): string[] {
  const shown = items.slice(0, MAX_LINES).map((s) => `• ${s}`)
  return items.length > MAX_LINES ? [...shown, `… y ${items.length - MAX_LINES} más`] : shown
}

export function infraMessage(a: {
  host: string
  opened: Item[]
  reminded: Item[]
  recovered: string[]
  link: string
}): AlertMessage {
  const failing = [...a.opened, ...a.reminded]
  const lines: string[] = []
  const critical = failing.some((i) => i.level === 'critical')
  if (failing.length) {
    lines.push(
      `${critical ? '🔴' : '⚠️'} Servidor ${a.host}: ${plural(failing.length, 'problema', 'problemas')}`,
    )
    if (a.opened.length) {
      lines.push(
        ...(a.reminded.length ? ['Nuevos:'] : []),
        ...bullets(a.opened.map((i) => i.summary)),
      )
    }
    if (a.reminded.length) {
      lines.push('Siguen sin resolverse:', ...bullets(a.reminded.map((i) => i.summary)))
    }
  }
  if (a.recovered.length) {
    lines.push(
      failing.length
        ? '✅ Recuperado:'
        : `✅ Servidor ${a.host}: ${plural(a.recovered.length, 'problema resuelto', 'problemas resueltos')}`,
      ...bullets(a.recovered),
    )
  }
  const subject = failing.length
    ? `Servidor ${a.host}: ${plural(failing.length, 'problema', 'problemas')}`
    : `Servidor ${a.host}: recuperado`
  return asEmail(
    subject,
    lines,
    a.link,
    'Abrir la consola',
    'Aviso automático de la vigilancia del servidor. Los umbrales y los destinos se editan en la consola › IA.',
  )
}

export function infraTestMessage(link: string): AlertMessage {
  return asEmail(
    'Prueba de los avisos del servidor',
    [
      '🔔 Prueba de los avisos del servidor.',
      'Aquí te llegarán: servicio caído, disco o memoria llenos, respaldo atrasado, certificado por vencer y WhatsApp sin recepción.',
    ],
    link,
    'Abrir la consola',
    'Aviso automático de la plataforma.',
  )
}

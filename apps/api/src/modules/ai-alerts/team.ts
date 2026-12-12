import type { AiAlertDeliveryStatus, AiAlertTopic } from '@inmobiliaria/contracts'
import { escapeHtml } from '../../integrations/email/templates'
import {
  type AlertDeps,
  activeTargets,
  alertChannel,
  sendToTarget,
  type TargetRow,
} from './deliver'

/*
 * Avisos del día a día al EQUIPO (citas y atención) por los destinos de la inmobiliaria
 * (Configuración › Notificaciones): un grupo de WhatsApp de todo el equipo, celulares o correos.
 * Por ejemplo, «que la IA escriba al grupo del equipo» cuando agenda. Leídos en
 * cada aviso (sin caché): un cambio en el panel aplica en el siguiente. Sin destinos del tema, el
 * llamador sigue con el asesor asignado o el administrador, como antes.
 */

export type TeamTopic = Exclude<AiAlertTopic, 'ai_failures'>

/** Tema del aviso según con qué tiene que ver: citas y recordatorios → `appointments`; lo demás, atención. */
export function teamTopicOf(related: { type: string } | null | undefined): TeamTopic {
  return related?.type === 'appointment' || related?.type === 'reminder'
    ? 'appointments'
    : 'attention'
}

export interface TeamDelivery {
  target: TargetRow
  status: AiAlertDeliveryStatus
}

/**
 * Un mismo hecho puede generar el aviso para el asesor Y para el administrador (p. ej. la
 * cancelación tardía): al grupo le llega una sola vez. Ventana corta, en memoria (una API).
 */
const DEDUP_MS = 2 * 60_000
const recent = new Map<string, number>()
function seenRecently(key: string, now: number): boolean {
  for (const [k, at] of recent) if (now - at > DEDUP_MS) recent.delete(k)
  if (recent.has(key)) return true
  recent.set(key, now)
  return false
}

/** Solo para pruebas: olvida los avisos recientes. */
export function resetTeamNoticeDedup() {
  recent.clear()
}

/**
 * Envía el aviso a los destinos activos del tema. `targets: 0` = la inmobiliaria no configuró
 * destinos para ese tema (el llamador decide). `duplicate` = ya se envió hace un momento. Nunca lanza.
 */
export async function deliverTeamNotice(
  deps: AlertDeps,
  tenantId: string,
  topic: TeamTopic,
  msg: { text: string; subject: string },
): Promise<{ targets: number; deliveries: TeamDelivery[]; duplicate: boolean }> {
  const targets = await activeTargets(deps, tenantId, topic).catch((err) => {
    deps.logger.warn({ err, tenantId }, 'no se pudieron leer los destinos del equipo')
    return [] as TargetRow[]
  })
  if (!targets.length) return { targets: 0, deliveries: [], duplicate: false }
  if (seenRecently(`${tenantId}|${topic}|${msg.text}`, Date.now())) {
    return { targets: targets.length, deliveries: [], duplicate: true }
  }
  const needsWhatsapp = targets.some((t) => t.kind !== 'email')
  const channel = needsWhatsapp ? await alertChannel(deps, tenantId).catch(() => null) : null
  const html = `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${escapeHtml(
    msg.text,
  )
    .replaceAll('*', '')
    .replaceAll('\n', '<br>')}</div>`
  const deliveries: TeamDelivery[] = []
  for (const target of targets) {
    const status = await sendToTarget(
      deps,
      target,
      { subject: msg.subject, text: msg.text, html },
      channel,
    )
    deliveries.push({ target, status })
  }
  return { targets: targets.length, deliveries, duplicate: false }
}

import type { TemplateMessage } from './types'

/*
 * Las 8 plantillas heredadas del bot v1 (aprobadas en Meta con estos nombres y el orden de
 * parámetros indicado). En Evolution se envía `fallbackText`; en Twilio el Content SID
 * configurado para el canal (si no hay, `fallbackText`).
 * Los botones de `cita_visita_propietario` vuelven en el webhook como `action:appointmentId`
 * (confirm | reschedule | unavailable).
 */

export const OWNER_ACTIONS = ['confirm', 'reschedule', 'unavailable'] as const
export type OwnerAction = (typeof OWNER_ACTIONS)[number]

/** Textos de los botones (y de las respuestas escritas aceptadas, sin distinguir mayúsculas). */
export const OWNER_ACTION_LABELS: Record<OwnerAction, string> = {
  confirm: 'Confirmar visita',
  reschedule: 'Reprogramar',
  unavailable: 'Ya no disponible',
}

/** Interpreta `action:appointmentId` o el texto del botón. */
export function parseOwnerReply(
  payload: string | null,
  text: string,
): { action: OwnerAction; appointmentId: string | null } | null {
  if (payload?.includes(':')) {
    const [act, id] = payload.split(':', 2) as [string, string]
    const action = OWNER_ACTIONS.find((a) => a === act.trim())
    if (action)
      return { action, appointmentId: /^[0-9a-f-]{36}$/i.test(id.trim()) ? id.trim() : null }
  }
  const normalized = text.trim().toLowerCase()
  for (const action of OWNER_ACTIONS) {
    if (OWNER_ACTION_LABELS[action].toLowerCase() === normalized)
      return { action, appointmentId: null }
  }
  return null
}

const PRIORITY_LABEL: Record<string, string> = {
  normal: 'NORMAL',
  high: 'ALTA',
  critical: 'CRÍTICA',
}

export const templates = {
  citaAgendada(p: {
    clientName: string
    clientPhone: string
    propertyTitle: string
    when: string
    notes: string
  }): TemplateMessage {
    return {
      name: 'cita_agendada',
      params: [p.clientName, p.clientPhone, p.propertyTitle, p.when, p.notes || 'Sin notas'],
      fallbackText: [
        '📅 *Nueva cita agendada*',
        '',
        `👤 *Cliente:* ${p.clientName} (${p.clientPhone})`,
        `🏠 *Propiedad:* ${p.propertyTitle}`,
        `🕐 *Fecha:* ${p.when}`,
        `📝 *Notas:* ${p.notes || 'Sin notas'}`,
      ].join('\n'),
    }
  },

  citaVisitaPropietario(p: {
    propertyTitle: string
    address: string
    when: string
    clientName: string
    clientPhone: string
    notes: string
    appointmentId: string
  }): TemplateMessage {
    return {
      name: 'cita_visita_propietario',
      params: [
        p.propertyTitle,
        p.address || 'Dirección disponible al agendar',
        p.when,
        p.clientName,
        p.clientPhone,
        p.notes || 'Sin notas',
      ],
      buttons: [
        { title: OWNER_ACTION_LABELS.confirm, payload: `confirm:${p.appointmentId}` },
        { title: OWNER_ACTION_LABELS.reschedule, payload: `reschedule:${p.appointmentId}` },
        { title: OWNER_ACTION_LABELS.unavailable, payload: `unavailable:${p.appointmentId}` },
      ],
      fallbackText: [
        '🏠 *Solicitud de visita a tu propiedad*',
        '',
        `*Propiedad:* ${p.propertyTitle}`,
        `*Dirección:* ${p.address || 'Dirección disponible al agendar'}`,
        `*Fecha:* ${p.when}`,
        `*Cliente:* ${p.clientName} (${p.clientPhone})`,
        `*Notas:* ${p.notes || 'Sin notas'}`,
        '',
        'Responde con una de estas opciones:',
        `• *${OWNER_ACTION_LABELS.confirm}*`,
        `• *${OWNER_ACTION_LABELS.reschedule}*`,
        `• *${OWNER_ACTION_LABELS.unavailable}*`,
      ].join('\n'),
    }
  },

  citaCancelada(p: {
    propertyTitle: string
    when: string
    clientName: string
    clientPhone: string
    reason: string
  }): TemplateMessage {
    return {
      name: 'cita_cancelada',
      params: [p.propertyTitle, p.when, p.clientName, p.clientPhone, p.reason],
      fallbackText: [
        '❌ *Cita cancelada*',
        '',
        `🏠 *Propiedad:* ${p.propertyTitle}`,
        `🕐 *Fecha:* ${p.when}`,
        `👤 *Cliente:* ${p.clientName} (${p.clientPhone})`,
        `📝 *Motivo:* ${p.reason}`,
      ].join('\n'),
    }
  },

  escalacionHumano(p: {
    clientName: string
    clientPhone: string
    detail: string
    priority: string
  }): TemplateMessage {
    const priority = PRIORITY_LABEL[p.priority] ?? p.priority.toUpperCase()
    return {
      name: 'escalacion_humano',
      params: [p.clientName, p.clientPhone, p.detail, priority],
      fallbackText: [
        '🚨 *Un cliente necesita atención humana*',
        '',
        `👤 *Cliente:* ${p.clientName} (${p.clientPhone})`,
        `📝 *Motivo:* ${p.detail}`,
        `⚠️ *Prioridad:* ${priority}`,
      ].join('\n'),
    }
  },

  escalacionPropiedad(p: {
    clientName: string
    clientPhone: string
    propertyTitle: string
    detail: string
    priority: string
  }): TemplateMessage {
    const priority = PRIORITY_LABEL[p.priority] ?? p.priority.toUpperCase()
    return {
      name: 'escalacion_propiedad',
      params: [p.clientName, p.clientPhone, p.propertyTitle, p.detail, priority],
      fallbackText: [
        '🛠️ *Reporte sobre una propiedad*',
        '',
        `👤 *Inquilino:* ${p.clientName} (${p.clientPhone})`,
        `🏠 *Propiedad:* ${p.propertyTitle}`,
        `📝 *Problema:* ${p.detail}`,
        `⚠️ *Prioridad:* ${priority}`,
      ].join('\n'),
    }
  },

  consultaDisponibilidad(p: {
    clientName: string
    propertyTitle: string
    date: string
  }): TemplateMessage {
    return {
      name: 'consulta_disponibilidad',
      params: [p.clientName, p.propertyTitle, p.date],
      fallbackText: [
        '🔎 *Consulta de disponibilidad*',
        '',
        `👤 *Cliente:* ${p.clientName}`,
        `🏠 *Propiedad:* ${p.propertyTitle}`,
        `📅 *Fecha:* ${p.date}`,
      ].join('\n'),
    }
  },

  /**
   * primer recordatorio o final; las horas antes las pone el nodo (ya no son 24 h y 1 h
   * fijas), así que el texto no dice «mañana» ni «en una hora»: dice la fecha. Los NOMBRES de
   * plantilla siguen siendo los aprobados en Meta (identificadores externos).
   */
  recordatorio(
    kind: 'first' | 'final',
    p: { clientName: string; propertyTitle: string; when: string; address: string },
  ): TemplateMessage {
    const label = kind === 'first' ? 'Recordatorio de visita' : 'Tu visita es en unas horas'
    return {
      name: kind === 'first' ? 'recordatorio_24h' : 'recordatorio_1h',
      params: [
        p.clientName,
        p.propertyTitle,
        p.when,
        p.address || 'Dirección disponible al agendar',
      ],
      fallbackText: [
        `⏰ *${label}*`,
        '',
        `👤 *Cliente:* ${p.clientName}`,
        `🏠 *Propiedad:* ${p.propertyTitle}`,
        `🕐 *Fecha:* ${p.when}`,
        `📍 *Dirección:* ${p.address || 'Dirección disponible al agendar'}`,
      ].join('\n'),
    }
  },

  /**
   * recordatorio al CLIENTE con "¿Confirmas?" (botones SÍ/NO): el primero o, si el primero
   * no salió, el final. Los botones vuelven
   * en el webhook como `appt_confirm:<id>` / `appt_decline:<id>` (messaging/appointments/attendance.ts).
   */
  recordatorioConfirmar(p: {
    clientName: string
    propertyTitle: string
    when: string
    address: string
    appointmentId: string
  }): TemplateMessage {
    return {
      name: 'recordatorio_24h_confirmar',
      params: [
        p.clientName,
        p.propertyTitle,
        p.when,
        p.address || 'Dirección disponible al agendar',
      ],
      buttons: [
        { title: ATTENDANCE_LABELS.yes, payload: `appt_confirm:${p.appointmentId}` },
        { title: ATTENDANCE_LABELS.no, payload: `appt_decline:${p.appointmentId}` },
      ],
      fallbackText: [
        `⏰ Hola ${p.clientName}, te recordamos tu visita a *${p.propertyTitle}*.`,
        '',
        `🕐 *Fecha:* ${p.when}`,
        `📍 *Dirección:* ${p.address || 'Dirección disponible al agendar'}`,
        '',
        '¿Confirmas tu asistencia? Responde *SÍ* o *NO*.',
      ].join('\n'),
    }
  },

  /**
   * cambio en la cita hecho por el equipo o el propietario, al CLIENTE. `fallbackText` es
   * el texto de siempre (canales con ventana, Evolution y Twilio sin Content SID); por Meta sale
   * la plantilla aprobada (vale fuera de las 24 h).
   */
  citaCambio(p: {
    clientName: string
    propertyTitle: string
    change: string
    when: string
    text: string
  }): TemplateMessage {
    return {
      name: 'cita_cambio',
      params: [p.clientName, p.propertyTitle, p.change, p.when],
      fallbackText: p.text,
    }
  },
} as const

/** Textos de los botones del recordatorio con confirmación (≤ 20 caracteres, Meta). */
export const ATTENDANCE_LABELS = { yes: 'Sí, asistiré', no: 'No podré ir' } as const

/** Fecha legible en la zona del tenant: "lunes, 9 de noviembre de 2026, 3:00 p. m.". */
export function formatWhen(date: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('es-CO', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString()
  }
}

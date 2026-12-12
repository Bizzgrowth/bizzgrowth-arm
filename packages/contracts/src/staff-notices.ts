/*
 * Textos de los avisos INTERNOS de citas (a asesores o al grupo del equipo), editables en
 * Configuración › Notificaciones. Mismo patrón que el mensaje del botón de WhatsApp: una
 * plantilla con variables `{cliente}`, `{inmueble}`, `{fecha}`, `{enlace_ficha}`… y vista previa.
 * SIN texto propio, el aviso sale como siempre (`STAFF_NOTICE_DEFAULTS` reproduce, línea por
 * línea, lo que se enviaba antes de poder editarlos).
 *
 * Guardado en `tenants.settings.notifications.staff_texts` (`{ <aviso>: plantilla }`; ausente =
 * el de siempre). Solo cambia el texto libre (Evolution / sin plantilla): las plantillas de Meta
 * aprobadas conservan sus parámetros.
 *
 * Reglas de armado (`renderStaffNotice`):
 *  - `{variable}` se reemplaza; una `{variable}` que el aviso no tiene queda tal cual (y el panel y
 *    la API la rechazan al guardar).
 *  - Una LÍNEA cuyas variables están todas vacías se omite (p. ej. la línea del enlace de la ficha
 *    cuando el aviso no tiene propiedad) y, si justo encima hay un rótulo sin variables que termina en «:»
 *    («🔗 Ver la propiedad:»), también se omite.
 *  - Espacios dobles o antes de «: . , ;» que deja una variable vacía se limpian, y nunca quedan más
 *    de una línea en blanco seguida.
 */

export const STAFF_NOTICE_KEYS = [
  'appointment_created',
  'appointment_cancelled',
  'appointment_rescheduled',
  'appointment_owner_confirmed',
  'appointment_late_cancel',
  'appointment_attendance_confirmed',
  'appointment_attendance_declined',
  'appointment_unconfirmed',
] as const
export type StaffNoticeKey = (typeof STAFF_NOTICE_KEYS)[number]

/** Largo máximo de una plantilla (cabe de sobra en un WhatsApp). */
export const STAFF_NOTICE_MAX = 1500

export interface StaffNoticeVariable {
  name: string
  /** Qué es (ayuda del botón «Insertar»). */
  label: string
  /** Valor de ejemplo para la vista previa. */
  example: string
}

const V = {
  cliente: { name: 'cliente', label: 'Nombre del cliente', example: 'Laura Gómez' },
  contacto: {
    name: 'contacto',
    label: 'Cómo contactarlo (celular o @usuario)',
    example: '+573001234567',
  },
  inmueble: {
    name: 'inmueble',
    label: 'Nombre de la propiedad',
    example: 'Apartamento 101 · Chía',
  },
  fecha: {
    name: 'fecha',
    label: 'Fecha y hora de la visita',
    example: 'martes 2 de diciembre, 3:00 p. m.',
  },
  enlace_ficha: {
    name: 'enlace_ficha',
    label: 'Enlace de la ficha de la propiedad',
    example: 'https://tu-inmobiliaria.co/p/tu-inmobiliaria/propiedades/…',
  },
  enlace_chat: {
    name: 'enlace_chat',
    label: 'Enlace del chat en el CRM',
    example: 'https://tu-inmobiliaria.co/bandeja?c=…',
  },
  motivo: { name: 'motivo', label: 'Motivo', example: 'el cliente pidió cambiarla' },
} as const satisfies Record<string, StaffNoticeVariable>

export const STAFF_NOTICE_VARIABLES: Record<StaffNoticeKey, readonly StaffNoticeVariable[]> = {
  appointment_created: [
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    { name: 'estado', label: 'Estado de la cita', example: 'pendiente de confirmar' },
    { name: 'agendada_por', label: 'Quién la agendó', example: 'Empleado IA' },
    { name: 'notas', label: 'Notas de la cita', example: 'prefiere en la tarde' },
    V.enlace_ficha,
    V.enlace_chat,
  ],
  appointment_cancelled: [
    V.inmueble,
    V.fecha,
    V.cliente,
    V.contacto,
    V.motivo,
    V.enlace_ficha,
    V.enlace_chat,
  ],
  appointment_rescheduled: [
    V.cliente,
    V.contacto,
    V.inmueble,
    {
      name: 'fecha_anterior',
      label: 'Fecha anterior',
      example: 'lunes 1 de diciembre, 10:00 a. m.',
    },
    V.fecha,
    {
      name: 'reprogramada_por',
      label: 'Quién la movió (vacío si fue el equipo)',
      example: 'por el cliente desde el chat',
    },
    { name: 'estado', label: 'Cómo quedó la cita', example: 'Pendiente de confirmar.' },
    V.enlace_ficha,
    V.enlace_chat,
  ],
  appointment_owner_confirmed: [
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    V.enlace_ficha,
    V.enlace_chat,
  ],
  appointment_late_cancel: [
    { name: 'quien', label: 'Quién canceló', example: 'El cliente' },
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    V.motivo,
  ],
  // el cliente respondió al recordatorio de 24 h.
  appointment_attendance_confirmed: [
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    V.enlace_ficha,
    V.enlace_chat,
  ],
  appointment_attendance_declined: [
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    { name: 'nota', label: 'Lo que dijo el cliente (si lo explicó)', example: 'viaja ese día' },
    V.enlace_ficha,
    V.enlace_chat,
  ],
  // el cliente no respondió a la confirmación.
  appointment_unconfirmed: [
    V.cliente,
    V.contacto,
    V.inmueble,
    V.fecha,
    V.enlace_ficha,
    V.enlace_chat,
  ],
}

export const STAFF_NOTICE_LABELS: Record<StaffNoticeKey, { title: string; when: string }> = {
  appointment_created: { title: 'Cita nueva', when: 'Cuando se agenda una cita.' },
  appointment_cancelled: { title: 'Cita cancelada', when: 'Cuando se cancela una cita.' },
  appointment_rescheduled: {
    title: 'Cita reprogramada',
    when: 'Cuando se cambia la fecha o la hora de una cita.',
  },
  appointment_owner_confirmed: {
    title: 'Propietario confirmó',
    when: 'Cuando el propietario aprueba la visita.',
  },
  appointment_late_cancel: {
    title: 'Cancelación tardía',
    when: 'Cuando el cliente o el propietario cancelan con muy poco tiempo.',
  },
  appointment_attendance_confirmed: {
    title: 'Cliente confirmó asistencia',
    when: 'Cuando el cliente responde «sí, asisto» al recordatorio de la visita.',
  },
  appointment_attendance_declined: {
    title: 'Cliente no podrá asistir',
    when: 'Cuando el cliente responde «no podré» al recordatorio y la visita sigue agendada.',
  },
  appointment_unconfirmed: {
    title: 'Cliente sin confirmar',
    when: 'Cuando el cliente no responde a la confirmación de la visita en el plazo de los ajustes de Recordatorios.',
  },
}

const LINKS = `🔗 Ver la propiedad:
{enlace_ficha}

💬 Abrir el chat en el CRM:
{enlace_chat}`

/** Lo que se enviaba antes de poder editarlos (no cambiar sin revisar `staff-text.ts`). */
export const STAFF_NOTICE_DEFAULTS: Record<StaffNoticeKey, string> = {
  appointment_created: `📅 *Nueva cita agendada*

👤 *Cliente:* {cliente} ({contacto})
🏠 *Propiedad:* {inmueble}
🕐 *Fecha:* {fecha}
📌 *Estado:* {estado}
🤖 *Agendada por:* {agendada_por}
📝 *Notas:* {notas}

${LINKS}`,
  appointment_cancelled: `❌ *Cita cancelada*

🏠 *Propiedad:* {inmueble}
🕐 *Fecha:* {fecha}
👤 *Cliente:* {cliente} ({contacto})
📝 *Motivo:* {motivo}

${LINKS}`,
  appointment_rescheduled: `🔁 Cita reprogramada {reprogramada_por}: {cliente} ({contacto}) — *{inmueble}*. Antes: {fecha_anterior}. Ahora: {fecha}. {estado}

${LINKS}`,
  appointment_owner_confirmed: `✅ El propietario confirmó la visita de {cliente} ({contacto}) a *{inmueble}* el {fecha}.

${LINKS}`,
  appointment_late_cancel: `⚠️ Cancelación tardía: {quien} canceló la visita a *{inmueble}* del {fecha} ({contacto}). Motivo: {motivo}.`,
  appointment_attendance_confirmed: `✅ *Asistencia confirmada*

👤 *Cliente:* {cliente} ({contacto})
🏠 *Propiedad:* {inmueble}
🕐 *Fecha:* {fecha}

El cliente respondió que SÍ asistirá a la visita.

${LINKS}`,
  appointment_attendance_declined: `⚠️ *El cliente no podrá asistir*

👤 *Cliente:* {cliente} ({contacto})
🏠 *Propiedad:* {inmueble}
🕐 *Fecha:* {fecha}
📝 *Dijo:* {nota}

Respondió que NO podrá asistir. La visita sigue agendada: llámalo para reagendarla o cancélala desde el panel.

${LINKS}`,
  appointment_unconfirmed: `⚠️ *{cliente} no ha confirmado su visita*

🏠 *Propiedad:* {inmueble}
🕐 *Fecha:* {fecha}
📞 *Contacto:* {contacto}

Se le pidió confirmar y no ha respondido: llámalo o escríbele.

${LINKS}`,
}

const VAR_RE = /\{([a-z_]+)\}/g

/** Variables `{x}` de la plantilla que ese aviso no tiene (para avisar al escribirla). */
export function unknownStaffNoticeVariables(key: StaffNoticeKey, template: string): string[] {
  const known = new Set(STAFF_NOTICE_VARIABLES[key].map((v) => v.name))
  const bad = new Set<string>()
  for (const m of template.matchAll(VAR_RE)) if (m[1] && !known.has(m[1])) bad.add(m[1])
  return [...bad]
}

/** Valores de ejemplo de un aviso (vista previa). */
export function staffNoticeSample(key: StaffNoticeKey): Record<string, string> {
  return Object.fromEntries(STAFF_NOTICE_VARIABLES[key].map((v) => [v.name, v.example]))
}

/** Arma el aviso con la plantilla de la inmobiliaria (o la de siempre) y los valores reales. */
export function renderStaffNotice(
  key: StaffNoticeKey,
  template: string | null | undefined,
  values: Readonly<Record<string, string | null | undefined>>,
): string {
  const known = new Set(STAFF_NOTICE_VARIABLES[key].map((v) => v.name))
  const tpl = template?.trim() ? template : STAFF_NOTICE_DEFAULTS[key]
  const out: { text: string; label: boolean }[] = []
  for (const raw of tpl.replace(/\r\n?/g, '\n').split('\n')) {
    let withVars = 0
    let empty = 0
    const text = raw.replace(VAR_RE, (whole, name: string) => {
      if (!known.has(name)) return whole
      withVars++
      const v = (values[name] ?? '').trim()
      if (v === '') empty++
      return v
    })
    if (withVars > 0 && empty === withVars) {
      // Línea sin nada que mostrar: se va, y su rótulo («🔗 Ver la propiedad:») también.
      if (out.at(-1)?.label) out.pop()
      continue
    }
    const cleaned = (
      empty > 0 ? text.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([:.,;])/g, '$1') : text
    ).replace(/[ \t]+$/, '')
    out.push({ text: cleaned, label: withVars === 0 && /:\s*$/.test(cleaned) })
  }
  return out
    .map((l) => l.text)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

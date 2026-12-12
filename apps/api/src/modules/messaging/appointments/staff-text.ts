import { APPOINTMENT_STATUS_LABELS, renderStaffNotice } from '@inmobiliaria/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { conversations } from '../../../db/schema'
import { catalogUrls } from '../../assistant/compile'
import type { NotifierDeps } from '../notifier'
import { botCtx, leadContactLabel } from '../store'
import type { AppointmentDetail } from './store'

/*
 * Texto de los avisos INTERNOS de citas (asesor o grupo del equipo), formato aprobado por
 * el usuario : datos en líneas, estado, quién la agendó y dos enlaces. El de la
 * propiedad va PRIMERO (WhatsApp arma la vista previa con la foto del primer enlace) y luego el
 * chat en la Bandeja. Solo cambia el texto por Evolution (`fallbackText`): los parámetros de las
 * plantillas de Meta siguen igual.
 */

/** Para el equipo, el estado dice qué falta (no solo cómo se llama). */
const STAFF_STATUS: Record<string, string> = {
  scheduled: 'pendiente de confirmar',
  confirmed: 'confirmada',
  pending_approval: 'esperando la aprobación del propietario',
}
const statusText = (s: string) =>
  STAFF_STATUS[s] ??
  (APPOINTMENT_STATUS_LABELS[s as keyof typeof APPOINTMENT_STATUS_LABELS] ?? s).toLowerCase()

/** Celular (se puede tocar para llamar), @usuario o cómo contactarlo si WhatsApp lo ocultó. */
export function staffContact(lead: AppointmentDetail['lead']): string {
  const channel =
    lead.channel === 'instagram' ? 'Instagram' : lead.channel === 'messenger' ? 'Messenger' : null
  const handle = lead.channelHandle ? `${channel ? `${channel} ` : ''}${lead.channelHandle}` : null
  if (lead.phone) return handle ? `${lead.phone} · ${handle}` : lead.phone
  if (handle) return handle
  return channel
    ? `${channel}, sin número: escríbele desde el chat`
    : 'WhatsApp no comparte su número: escríbele desde el chat'
}

/**
 * Las notas que escribe el Empleado IA suelen repetir el nombre y la propiedad («Laura Gómez,
 * cédula 123. Visita Apartamento 101…»): se quita lo que ya está arriba y queda lo nuevo.
 */
export function staffNotes(notes: string | null, clientName: string | null): string {
  let n = (notes ?? '').trim()
  if (clientName) {
    const lower = n.toLowerCase()
    const name = clientName.trim().toLowerCase()
    if (name && lower.startsWith(name)) n = n.slice(name.length).replace(/^[\s,.:;-]+/, '')
  }
  const kept = n
    .split(/(?<=\.)\s+/)
    .map((s) => s.trim())
    .filter((s) => s && !/^visita\b/i.test(s))
    .join(' ')
    .replace(/\.$/, '')
  return kept || 'sin notas'
}

export interface StaffLinks {
  propertyUrl: string | null
  chatUrl: string | null
}

/** Enlaces del aviso: ficha pública de la propiedad y el chat del cliente en la Bandeja. */
export async function staffLinks(
  deps: NotifierDeps,
  tenantId: string,
  detail: AppointmentDetail,
  slug: string,
): Promise<StaffLinks> {
  const base = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
  const propertyUrl = detail.property
    ? catalogUrls(base, slug).property_url.replace('{id}', detail.property.id)
    : null
  const [conv] = await deps.data
    .withTenant(botCtx(tenantId), (tx) =>
      tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(and(eq(conversations.tenantId, tenantId), eq(conversations.leadId, detail.lead.id)))
        .orderBy(desc(conversations.updatedAt))
        .limit(1),
    )
    .catch(() => [])
  return { propertyUrl, chatUrl: conv ? `${base}/bandeja?c=${conv.id}` : null }
}

const linkValues = (l: StaffLinks) => ({ enlace_ficha: l.propertyUrl, enlace_chat: l.chatUrl })

type Lead = AppointmentDetail['lead']
/** Plantilla propia de la inmobiliaria para ese aviso (`settings.notifications.staff_texts`). */
type Template = string | null | undefined

/*
 * Cada aviso sale de `renderStaffNotice` (contracts): la plantilla de la inmobiliaria o, sin
 * ella, la de siempre (`STAFF_NOTICE_DEFAULTS`, idéntica al texto que se armaba aquí a mano).
 */

/** «Nueva cita agendada» completa para el equipo. */
export function newAppointmentText(p: {
  detail: AppointmentDetail
  title: string
  when: string
  source: 'bot' | 'manual'
  links: StaffLinks
  template?: Template
}): string {
  const { detail } = p
  return renderStaffNotice('appointment_created', p.template, {
    cliente: detail.lead.name ?? 'Cliente',
    contacto: staffContact(detail.lead),
    inmueble: p.title,
    fecha: p.when,
    estado: statusText(detail.appt.status),
    agendada_por: p.source === 'bot' ? 'Empleado IA' : 'el equipo',
    notas: staffNotes(detail.appt.notes, detail.lead.name),
    ...linkValues(p.links),
  })
}

/** «Cita cancelada» para el asesor o el grupo del equipo. */
export function cancelledStaffText(p: {
  lead: Lead
  title: string
  when: string
  reason: string
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_cancelled', p.template, {
    inmueble: p.title,
    fecha: p.when,
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    motivo: p.reason,
    ...linkValues(p.links),
  })
}

/** «Cita reprogramada»: `state` es cómo quedó (aprobación pendiente, sigue confirmada…). */
export function rescheduledStaffText(p: {
  lead: Lead
  title: string
  before: string
  when: string
  byClient: boolean
  state: string
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_rescheduled', p.template, {
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    inmueble: p.title,
    fecha_anterior: p.before,
    fecha: p.when,
    reprogramada_por: p.byClient ? 'por el cliente desde el chat' : '',
    estado: p.state,
    ...linkValues(p.links),
  })
}

/** «El propietario confirmó la visita». */
export function ownerConfirmedStaffText(p: {
  lead: Lead
  title: string
  when: string
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_owner_confirmed', p.template, {
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    inmueble: p.title,
    fecha: p.when,
    ...linkValues(p.links),
  })
}

/** «Cancelación tardía» (aviso interno; nunca al cliente por este motivo). */
export function lateCancelStaffText(p: {
  lead: Lead
  by: 'client' | 'owner'
  title: string
  when: string
  reason: string
  template?: Template
}): string {
  return renderStaffNotice('appointment_late_cancel', p.template, {
    quien: p.by === 'owner' ? 'El propietario' : (p.lead.name ?? 'El cliente'),
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    inmueble: p.title,
    fecha: p.when,
    motivo: p.reason,
  })
}

/** el cliente respondió «sí, asisto» al recordatorio. */
export function attendanceConfirmedStaffText(p: {
  lead: Lead
  title: string
  when: string
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_attendance_confirmed', p.template, {
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    inmueble: p.title,
    fecha: p.when,
    ...linkValues(p.links),
  })
}

/** el cliente no respondió a la confirmación de la visita. */
export function unconfirmedStaffText(p: {
  lead: Lead
  title: string
  when: string
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_unconfirmed', p.template, {
    cliente: p.lead.name ?? 'Cliente',
    contacto: staffContact(p.lead),
    inmueble: p.title,
    fecha: p.when,
    ...linkValues(p.links),
  })
}

/** el cliente respondió «no podré» al recordatorio (la visita sigue agendada). */
export function attendanceDeclinedStaffText(p: {
  lead: Lead
  title: string
  when: string
  note: string | null
  links: StaffLinks
  template?: Template
}): string {
  return renderStaffNotice('appointment_attendance_declined', p.template, {
    cliente: p.lead.name ?? 'Cliente',
    contacto: leadContactLabel(p.lead),
    inmueble: p.title,
    fecha: p.when,
    nota: p.note,
    ...linkValues(p.links),
  })
}

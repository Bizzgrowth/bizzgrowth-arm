import {
  APPOINTMENT_STATUS_LABELS,
  PROPERTY_NOTICE_APPOINTMENT_STATUSES,
  PROPERTY_STATUS_LABELS,
  type PropertyStatus,
} from '@inmobiliaria/contracts'
import { and, asc, eq, gt, inArray } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { appointments, leads, properties } from '../../db/schema'
import { formatWhen } from '../../integrations/whatsapp'
import type { JobDeps } from '../../jobs/automations'
import type { DomainEventMap } from '../../lib/domain-events'
import { notify } from '../messaging/notifier'
import { botCtx, type StaffRecipient, staffRecipient, tenantInfo } from '../messaging/store'

/*
 * Aviso de propiedad no disponible con citas futuras (manejador de `property.deactivated`).
 *
 * Cuando una propiedad sale de `active` (el staff la marca inactiva/vendida/arrendada, o el
 * propietario responde que ya no está disponible), sus citas futuras abiertas (scheduled,
 * confirmed, pending_approval) NO se cancelan solas: la conversación con el cliente es del asesor.
 * Este manejador le manda a cada asesor asignado (o, sin asesor, al contacto de visitas de la
 * propiedad o al administrador) la lista de SUS citas afectadas por el canal del tenant (WhatsApp;
 * correo si no hay canal o falla). El panel muestra el mismo aviso en la ficha y en cada cita.
 *
 * Se relee todo de la base al procesar: si la propiedad ya volvió a `active` no se avisa nada.
 */

type Payload = DomainEventMap['property.deactivated']

export interface AffectedAppointment {
  id: string
  scheduledAt: Date
  status: string
  assignedTo: string | null
  leadName: string | null
  leadPhone: string | null
}

/** Citas futuras abiertas de la propiedad (RLS del tenant), de la más próxima a la más lejana. */
async function affectedAppointments(
  tx: Tx,
  propertyId: string,
  now: Date,
): Promise<AffectedAppointment[]> {
  return tx
    .select({
      id: appointments.id,
      scheduledAt: appointments.scheduledAt,
      status: appointments.status,
      assignedTo: appointments.assignedTo,
      leadName: leads.name,
      leadPhone: leads.phone,
    })
    .from(appointments)
    .innerJoin(leads, eq(leads.id, appointments.leadId))
    .where(
      and(
        eq(appointments.propertyId, propertyId),
        inArray(appointments.status, [...PROPERTY_NOTICE_APPOINTMENT_STATUSES]),
        gt(appointments.scheduledAt, now),
      ),
    )
    .orderBy(asc(appointments.scheduledAt))
}

/** Texto del aviso (WhatsApp y correo). Exportado para los tests. */
export function unavailableNoticeText(args: {
  title: string
  propertyCode: string | null
  status: string
  reason: Payload['reason']
  items: AffectedAppointment[]
  timeZone: string
  panelUrl: string
}): string {
  const label = PROPERTY_STATUS_LABELS[args.status as PropertyStatus] ?? args.status
  const ref = `*${args.title}* (${args.propertyCode ?? 's/c'})`
  const head =
    args.reason === 'owner_unavailable'
      ? `🏠 La propiedad ${ref} quedó inactiva: el propietario indicó que ya no está disponible.`
      : args.status === 'reserved'
        ? `🏠 La propiedad ${ref} quedó reservada: el Empleado IA ya no agenda visitas nuevas.`
        : `🏠 La propiedad ${ref} ya no está disponible (estado: ${label.toLowerCase()}).`
  if (args.items.length === 0) return head
  const n = args.items.length
  const lines = args.items.map((a) => {
    const phone = a.leadPhone ?? 'sin teléfono visible'
    const who = a.leadName ? `${a.leadName} (${phone})` : phone
    const st = APPOINTMENT_STATUS_LABELS[a.status as keyof typeof APPOINTMENT_STATUS_LABELS]
    return `• ${formatWhen(a.scheduledAt, args.timeZone)} — ${who} · ${st ?? a.status}`
  })
  return [
    head,
    '',
    n === 1
      ? 'Tienes 1 visita futura con esta propiedad que NO se canceló sola:'
      : `Tienes ${n} visitas futuras con esta propiedad que NO se cancelaron solas:`,
    ...lines,
    '',
    `Habla con cada cliente y cancela (con aviso) o reprograma desde el panel: ${args.panelUrl}`,
  ].join('\n')
}

export async function noticePropertyUnavailable(
  deps: JobDeps,
  tenantId: string,
  p: Payload,
): Promise<{ notified: number; appointments: number }> {
  const now = deps.integrations.clock.now()
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [prop] = await tx.select().from(properties).where(eq(properties.id, p.propertyId))
    if (!prop || prop.status === 'active') return null
    const info = await tenantInfo(tx, tenantId)
    const items = await affectedAppointments(tx, prop.id, now)
    // Un destinatario por asesor: el asignado a la cita; si no tiene, el contacto de visitas de
    // la propiedad (o el administrador / teléfono de avisos del tenant, vía `staffRecipient`).
    const groups = new Map<string, { staff: StaffRecipient; items: AffectedAppointment[] }>()
    const targets =
      items.length > 0
        ? items.map((a) => ({ userId: a.assignedTo ?? prop.contactForVisits, item: a }))
        : p.reason === 'owner_unavailable'
          ? [{ userId: prop.contactForVisits, item: null }]
          : []
    const cache = new Map<string, StaffRecipient | null>()
    for (const t of targets) {
      const key = t.userId ?? '-'
      if (!cache.has(key)) {
        cache.set(key, await staffRecipient(tx, tenantId, t.userId, info?.settings))
      }
      const staff = cache.get(key)
      if (!staff) continue
      const gk = staff.userId ?? staff.phone ?? staff.email ?? key
      const g = groups.get(gk) ?? { staff, items: [] }
      if (t.item) g.items.push(t.item)
      groups.set(gk, g)
    }
    return { prop, info, items, groups: [...groups.values()] }
  })
  if (!ctx) return { notified: 0, appointments: 0 }

  const timeZone = ctx.info?.settings.timezone ?? 'America/Bogota'
  const panelUrl = `${deps.env.PUBLIC_APP_URL.replace(/\/$/, '')}/properties/${ctx.prop.id}`
  let notified = 0
  for (const g of ctx.groups) {
    if (!g.staff.phone && !g.staff.email) continue
    const text = unavailableNoticeText({
      title: ctx.prop.title,
      propertyCode: ctx.prop.propertyCode,
      status: ctx.prop.status,
      reason: p.reason,
      items: g.items,
      timeZone,
      panelUrl,
    })
    await notify(deps, {
      tenantId,
      recipient: {
        phone: g.staff.phone,
        name: g.staff.name,
        email: g.staff.email,
        type: g.staff.type,
      },
      text,
      emailSubject:
        g.items.length > 0
          ? `Revisa ${g.items.length === 1 ? '1 visita' : `${g.items.length} visitas`}: ${ctx.prop.title} ya no está disponible`
          : `Propiedad inactiva: ${ctx.prop.title}`,
    })
    notified++
  }
  return { notified, appointments: ctx.items.length }
}

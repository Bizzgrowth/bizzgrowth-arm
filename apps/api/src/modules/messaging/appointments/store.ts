import type { AppointmentStatus } from '@inmobiliaria/contracts'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { Tx } from '../../../db/client'
import {
  appointments,
  leads,
  ownerAvailability,
  owners,
  properties,
  users,
} from '../../../db/schema'
import { publishEvent } from '../../../realtime/hub'
import { leadAddressSql } from '../lead-address'
import type { Recipient } from '../notifier'
import { botPropertyStatus } from '../property-availability'

/*
 * Citas desde el bot (contratos B.5/B.6/B.9/B.10): consulta, transiciones y notas. La creación
 * con validación de cupo está en `create.ts` y la reprogramación en
 * `modules/appointments/reschedule.ts` (compartida con el panel).
 * El bot NUNCA agenda una propiedad que no esté `active` (inactiva, vendida, arrendada).
 */

export const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
export const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = [
  'scheduled',
  'confirmed',
  'pending_approval',
]

export interface Slot {
  day: string
  day_of_week: number
  start: string
  end: string
}

export type AppointmentRow = typeof appointments.$inferSelect

const advisorUser = alias(users, 'advisor_user')

export interface AppointmentDetail {
  appt: AppointmentRow
  lead: {
    id: string
    name: string | null
    phone: string | null
    /** dirección de WhatsApp (teléfono, o LID/BSUID si está oculto). */
    address: string | null
    email: string | null
    channel: string
    channelUserId: string | null
    channelHandle: string | null
    contactChannelId: string | null
  }
  property: {
    id: string
    title: string
    address: string | null
    /** `approximate` = la dirección solo sale hacia el cliente con la visita confirmada. */
    locationPrecision: string
    zone: string | null
    city: string | null
    status: string
    contactForVisits: string | null
  } | null
  owner: {
    id: string
    name: string
    phone: string
    email: string | null
    requiresApproval: boolean
  } | null
  advisor: { id: string; fullName: string; phone: string | null; email: string } | null
}

/**
 * Destinatario "cliente" de una cita: por su canal (Instagram/Messenger → ese canal, dentro de la
 * ventana de 24 h; WhatsApp → su teléfono). Ver notifier.ts.
 */
export function clientOf(lead: AppointmentDetail['lead']): Recipient {
  return {
    phone: lead.address ?? lead.phone,
    name: lead.name ?? 'Cliente',
    type: 'client',
    lead: {
      id: lead.id,
      channel: lead.channel,
      channelUserId: lead.channelUserId,
      contactChannelId: lead.contactChannelId,
    },
  }
}

export async function loadAppointment(tx: Tx, id: string): Promise<AppointmentDetail | null> {
  const [row] = await tx
    .select({
      appt: appointments,
      lead: {
        id: leads.id,
        name: leads.name,
        phone: leads.phone,
        /** dirección de WhatsApp para escribirle (teléfono, o LID/BSUID si está oculto). */
        address: leadAddressSql,
        email: leads.email,
        channel: leads.channel,
        channelUserId: leads.channelUserId,
        channelHandle: leads.channelHandle,
        contactChannelId: leads.contactChannelId,
      },
      property: {
        id: properties.id,
        title: properties.title,
        address: properties.address,
        locationPrecision: properties.locationPrecision,
        zone: properties.zone,
        city: properties.city,
        status: botPropertyStatus,
        contactForVisits: properties.contactForVisits,
      },
      owner: {
        id: owners.id,
        name: owners.name,
        phone: owners.phone,
        email: owners.email,
        requiresApproval: owners.requiresVisitApproval,
      },
      advisor: {
        id: advisorUser.id,
        fullName: advisorUser.fullName,
        phone: advisorUser.phone,
        email: advisorUser.email,
      },
    })
    .from(appointments)
    .innerJoin(leads, eq(leads.id, appointments.leadId))
    .leftJoin(properties, eq(properties.id, appointments.propertyId))
    .leftJoin(owners, eq(owners.id, properties.ownerId))
    .leftJoin(advisorUser, eq(advisorUser.id, appointments.assignedTo))
    .where(eq(appointments.id, id))
  if (!row) return null
  return {
    appt: row.appt,
    lead: row.lead,
    property: row.property?.id ? row.property : null,
    owner: row.owner?.id ? row.owner : null,
    advisor: row.advisor?.id ? row.advisor : null,
  }
}

export async function ownerSlots(tx: Tx, ownerId: string): Promise<Slot[]> {
  const rows = await tx
    .select()
    .from(ownerAvailability)
    .where(and(eq(ownerAvailability.ownerId, ownerId), eq(ownerAvailability.isActive, true)))
    .orderBy(asc(ownerAvailability.dayOfWeek), asc(ownerAvailability.startTime))
  return rows.map((s) => ({
    day: DAY_NAMES[s.dayOfWeek] ?? `Día ${s.dayOfWeek}`,
    day_of_week: s.dayOfWeek,
    start: s.startTime.slice(0, 5),
    end: s.endTime.slice(0, 5),
  }))
}

/** Transición idempotente: solo si el estado actual está en `from` (0 filas = otro la cerró). */
export async function transitionAppointment(
  tx: Tx,
  id: string,
  from: AppointmentStatus[],
  to: AppointmentStatus,
  extra: Partial<typeof appointments.$inferInsert> = {},
): Promise<AppointmentRow | null> {
  const [row] = await tx
    .update(appointments)
    .set({ status: to, ...extra })
    .where(and(eq(appointments.id, id), inArray(appointments.status, from)))
    .returning()
  if (row) {
    await publishEvent(tx, row.tenantId, 'appointment.updated', {
      id: row.id,
      scheduledAt: row.scheduledAt.toISOString(),
      status: to,
    })
  }
  return row ?? null
}

export async function appendNote(tx: Tx, id: string, note: string) {
  await tx
    .update(appointments)
    .set({ notes: sql`concat_ws(E'\n', nullif(${appointments.notes}, ''), ${note}::text)` })
    .where(eq(appointments.id, id))
}

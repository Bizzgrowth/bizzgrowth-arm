import { and, eq } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { availabilityInquiries, leads, properties } from '../../db/schema'
import { templates } from '../../integrations/whatsapp'
import { emitDomainEvent } from '../../lib/domain-events'
import { alreadyNotified, type NotifierDeps, notify } from './notifier'
import { botCtx, staffRecipient, tenantInfo } from './store'

/*
 * Consulta de disponibilidad AUTOMÁTICA al asesor (plantilla `consulta_disponibilidad`).
 *  cuando el bot NO encuentra horarios para visitar una propiedad (el
 * propietario exige aprobación y no tiene franjas activas), se avisa al asesor de la propiedad
 * para que consiga horarios. Garantías:
 *  - Como mucho UNA por propiedad y día (zona del tenant): clave única en
 *    `availability_inquiries` + `ON CONFLICT DO NOTHING` (idempotente ante reintentos del bot).
 *  - Se registra en la MISMA transacción que la consulta del bot y el envío va por el outbox
 *    (`availability.inquiry_requested`): si la transacción se revierte no hay mensaje, y si el
 *    proveedor falla se reintenta con backoff.
 *  - El manejador verifica `alreadyNotified` (no duplica aunque el evento se procese dos veces).
 */

/** Fecha local `YYYY-MM-DD` en la zona del tenant. */
export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/**
 * Registra la consulta del día para la propiedad (si no existía) y encola el aviso.
 * Devuelve true si se creó (se enviará la plantilla) y false si ya se había pedido hoy.
 */
export async function requestAvailabilityInquiry(
  tx: Tx,
  input: { tenantId: string; propertyId: string; leadId?: string | null; now: Date },
): Promise<boolean> {
  const info = await tenantInfo(tx, input.tenantId)
  const day = localDate(input.now, info?.settings.timezone ?? 'America/Bogota')
  const [row] = await tx
    .insert(availabilityInquiries)
    .values({
      tenantId: input.tenantId,
      propertyId: input.propertyId,
      leadId: input.leadId ?? null,
      inquiryDate: day,
    })
    .onConflictDoNothing({
      target: [
        availabilityInquiries.tenantId,
        availabilityInquiries.propertyId,
        availabilityInquiries.inquiryDate,
      ],
    })
    .returning({ id: availabilityInquiries.id })
  if (!row) return false
  await emitDomainEvent(tx, input.tenantId, 'availability.inquiry_requested', {
    inquiryId: row.id,
  })
  return true
}

/** `` → `7 de noviembre de 2026` (la fecha ya es local del tenant). */
const dateLabel = (iso: string) =>
  new Intl.DateTimeFormat('es-CO', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${iso}T12:00:00Z`))

/** Manejador del outbox: envía la plantilla al asesor de la propiedad (una sola vez). */
export async function sendAvailabilityInquiry(
  deps: NotifierDeps,
  tenantId: string,
  inquiryId: string,
): Promise<boolean> {
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx
      .select({
        inquiry: availabilityInquiries,
        title: properties.title,
        contact: properties.contactForVisits,
        leadName: leads.name,
      })
      .from(availabilityInquiries)
      .innerJoin(properties, eq(properties.id, availabilityInquiries.propertyId))
      .leftJoin(leads, eq(leads.id, availabilityInquiries.leadId))
      .where(
        and(eq(availabilityInquiries.id, inquiryId), eq(availabilityInquiries.tenantId, tenantId)),
      )
    if (!row) return null
    const info = await tenantInfo(tx, tenantId)
    const staff = await staffRecipient(tx, tenantId, row.contact, info?.settings)
    return { row, staff }
  })
  if (!ctx?.staff) return false
  if (
    await alreadyNotified(deps, tenantId, inquiryId, 'consulta_disponibilidad', ctx.staff.phone)
  ) {
    return false
  }
  const result = await notify(deps, {
    tenantId,
    recipient: {
      phone: ctx.staff.phone,
      name: ctx.staff.name,
      email: ctx.staff.email,
      type: ctx.staff.type,
    },
    template: templates.consultaDisponibilidad({
      clientName: ctx.row.leadName ?? 'Un cliente',
      propertyTitle: ctx.row.title,
      date: dateLabel(ctx.row.inquiry.inquiryDate),
    }),
    related: { type: 'availability_inquiry', id: inquiryId },
    emailSubject: `Consulta de disponibilidad: ${ctx.row.title}`,
  })
  return result.whatsapp || result.email
}

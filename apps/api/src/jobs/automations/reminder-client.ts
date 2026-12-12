import { and, eq } from 'drizzle-orm'
import { appointments } from '../../db/schema'
import type { TemplateMessage } from '../../integrations/whatsapp'
import { templates } from '../../integrations/whatsapp'
import { appendNote } from '../../modules/messaging/appointments'
import {
  CLIENT_NOTICE_BLOCK_TEXT,
  claimClientNotice,
  releaseClientNotice,
} from '../../modules/messaging/appointments/client-notice'
import type { ReminderKind } from '../../modules/messaging/appointments/reminder-plan'
import { approximateLabel, shareableAddress } from '../../modules/messaging/location-privacy'
import { notify } from '../../modules/messaging/notifier'
import { botCtx } from '../../modules/messaging/store'
import type { ResolvedChannel } from '../../modules/whatsapp/channels'
import { remindWithOptions } from './reminder-options'
import type { JobDeps } from './shared'

/*
 * Recordatorio al CLIENTE (ASISTENTE-CONFIGURABLE.md §8 y §24): anti-spam de
 * `client-notice.ts`, plantilla con SÍ/NO o sin él, y, si no le llega (tope, franja, plantilla sin
 * aprobar en Meta, canal caído), nota en la cita y aviso al asesor: nunca en silencio.
 */

const CONFIRM_TEMPLATE = 'recordatorio_24h_confirmar'

export const kindLabel = (kind: ReminderKind) =>
  kind === 'first' ? 'Primer recordatorio' : 'Recordatorio final'

export interface SendOptions {
  askConfirmation: boolean
  /** la confirmación con «Sí, voy» / «Reprogramar» (si la vía lo permite). */
  offerReschedule?: boolean
  now: Date
  timezone: string
  country: string
}

/** ¿Se puede usar la plantilla? En Meta, si su estado es conocido y no está aprobada, no. */
function templateUsable(channel: ResolvedChannel | null, name: string): boolean {
  if (channel?.row.provider !== 'meta') return true
  const state = channel.row.templatesState as {
    remote?: Record<string, { status?: string }>
  } | null
  const status = state?.remote?.[name]?.status
  return !status || status === 'approved'
}

export interface ReminderRow {
  appt: typeof appointments.$inferSelect
  lead: {
    id: string
    name: string | null
    phone: string | null
    /** dirección de WhatsApp (teléfono, o LID/BSUID si está oculto). */
    address: string | null
    channel: string
    channelUserId: string | null
    contactChannelId: string | null
  }
  title: string | null
  address: string | null
  locationPrecision: string | null
  zone: string | null
  city: string | null
}

/** Al CLIENTE (si el anti-spam lo permite). `true` = entregado. */
export async function remindClient(
  deps: JobDeps,
  tenantId: string,
  row: ReminderRow,
  o: SendOptions & {
    kind: ReminderKind
    when: string
    channel: ResolvedChannel | null
    staffPhone: string | null
    staff: StaffRecipient | null
  },
): Promise<boolean> {
  const id = row.appt.id
  const byPhone = !row.lead.channel || row.lead.channel === 'whatsapp'
  // Sin teléfono por WhatsApp, o el cliente ES el asesor (pruebas internas): no se duplica.
  if (byPhone && (!row.lead.address || row.lead.phone === o.staffPhone)) return false
  const blocked = await claimClientNotice(deps, {
    tenantId,
    appointmentId: id,
    lead: row.lead,
    timezone: o.timezone,
    country: o.country,
    now: o.now,
  })
  if (blocked) {
    await undelivered(deps, tenantId, row, o, CLIENT_NOTICE_BLOCK_TEXT[blocked])
    return false
  }
  // Con ubicación aproximada, solo zona y ciudad hasta que la visita esté confirmada.
  const address =
    shareableAddress({
      address: row.address,
      precision: row.locationPrecision === 'exact' ? 'exact' : 'approximate',
      confirmedVisit: row.appt.status === 'confirmed',
    }) ??
    (approximateLabel(row.zone, row.city) ||
      'Te confirmamos la dirección exacta al confirmar la visita')
  const base = {
    clientName: row.lead.name ?? 'Cliente',
    propertyTitle: row.title ?? 'la propiedad',
    when: o.when,
    address,
  }
  // «Sí, voy» / «Reprogramar» como menú (QR o dentro de 24 h por Meta); si la vía no lo
  // permite, sigue la plantilla aprobada SÍ/NO de siempre (un solo mensaje en ambos casos).
  if (o.askConfirmation && o.offerReschedule && byPhone) {
    const body = [
      `⏰ Hola ${base.clientName}, te recordamos tu visita a *${base.propertyTitle}*.`,
      '',
      `🕐 *Fecha:* ${base.when}`,
      `📍 *Dirección:* ${base.address || 'Dirección disponible al agendar'}`,
    ].join('\n')
    const viaMenu = await remindWithOptions(deps, tenantId, row, {
      channel: o.channel,
      now: o.now,
      body,
    })
    if (viaMenu === false) {
      await releaseClientNotice(deps, tenantId, id)
      await undelivered(deps, tenantId, row, o, 'el canal no lo entregó')
      return false
    }
    if (viaMenu) {
      await markRequested(deps, tenantId, id, o.now)
      return true
    }
  }
  const confirm = o.askConfirmation && templateUsable(o.channel, CONFIRM_TEMPLATE)
  const template: TemplateMessage = confirm
    ? templates.recordatorioConfirmar({ ...base, appointmentId: id })
    : templates.recordatorio(o.kind, base)
  // Por Meta (fuera de 24 h) solo salen plantillas aprobadas: con la plantilla rechazada o en
  // revisión no se intenta; se devuelve el aviso reservado y se le dice al asesor.
  if (byPhone && !templateUsable(o.channel, template.name)) {
    await releaseClientNotice(deps, tenantId, id)
    await undelivered(
      deps,
      tenantId,
      row,
      o,
      `la plantilla «${template.name}» no está aprobada en Meta`,
    )
    return false
  }
  const r = await notify(deps, {
    tenantId,
    ...(byPhone ? { channel: o.channel } : {}),
    recipient: {
      phone: row.lead.address,
      name: base.clientName,
      type: 'client',
      lead: {
        id: row.lead.id,
        channel: row.lead.channel,
        channelUserId: row.lead.channelUserId,
        contactChannelId: row.lead.contactChannelId,
      },
    },
    template,
    related: { type: 'reminder', id },
  })
  if (!r.whatsapp) {
    await releaseClientNotice(deps, tenantId, id)
    // Instagram/Messenger ya avisan al asesor por su cuenta (`notifier.ts`, fuera de ventana).
    if (byPhone) await undelivered(deps, tenantId, row, o, 'el canal no lo entregó')
    return false
  }
  if (confirm) await markRequested(deps, tenantId, id, o.now)
  return true
}

/** Se pidió la confirmación: queda `pending` (la respuesta la registra `attendance.ts`). */
async function markRequested(deps: JobDeps, tenantId: string, id: string, now: Date) {
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .update(appointments)
      .set({ clientConfirmation: 'pending', confirmationRequestedAt: now })
      .where(and(eq(appointments.id, id), eq(appointments.clientConfirmation, 'not_requested'))),
  )
}

export type StaffRecipient = {
  phone: string | null
  name: string
  email: string | null
  type: 'agent' | 'admin'
}

/** Al cliente no le llegó: nota en la cita y aviso al asesor (nunca en silencio). */
async function undelivered(
  deps: JobDeps,
  tenantId: string,
  row: ReminderRow,
  o: { kind: ReminderKind; when: string; staff: StaffRecipient | null },
  why: string,
) {
  const label = kindLabel(o.kind)
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    appendNote(tx, row.appt.id, `${label} no enviado al cliente: ${why}.`),
  )
  if (!o.staff) return
  const client = row.lead.name ?? 'el cliente'
  await notify(deps, {
    tenantId,
    recipient: o.staff,
    text: `ℹ️ ${label} de la visita del ${o.when} no le llegó a ${client}: ${why}. Si hace falta, recuérdasela tú.`,
    related: { type: 'reminder', id: row.appt.id },
    emailSubject: `Recordatorio no entregado: ${client}`,
  })
}

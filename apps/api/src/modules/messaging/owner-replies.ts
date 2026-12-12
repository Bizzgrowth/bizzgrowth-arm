import { and, desc, eq, inArray, or, sql } from 'drizzle-orm'
import { appointments, owners, properties } from '../../db/schema'
import { digits, formatWhen, type OwnerAction } from '../../integrations/whatsapp'
import { emitDomainEvent, requestExternalSync } from '../../lib/domain-events'
import { publishEvent } from '../../realtime/hub'
import { cancellationFields } from '../appointments/cancellation'
import { readPublishedAssistantConfig } from '../assistant/runtime'
import type { ResolvedChannel } from '../whatsapp/channels'
import {
  ACTIVE_APPOINTMENT_STATUSES,
  appendNote,
  clientOf,
  loadAppointment,
  transitionAppointment,
} from './appointments'
import { createEscalationDedup } from './escalations'
import { type NotifierDeps, notify, type Recipient } from './notifier'
import { isAvailableStatus } from './property-availability'
import { botCtx, logStep, tenantInfo } from './store'

/*
 * Respuestas del propietario a `cita_visita_propietario` (botones o texto):
 *  - Confirmar visita → cita `confirmed` + aviso al cliente.
 *  - Reprogramar      → cita `cancelled` + escalación (alta) + aviso al cliente.
 *  - Ya no disponible → propiedad `inactive` + cita `cancelled` + escalación + aviso al cliente.
 * Transiciones idempotentes: si la cita ya cambió (otro canal/duplicado) no se re-notifica.
 * Con payload `action:appointmentId` se resuelve ESA cita, siempre acotada a las propiedades
 * del propietario; sin id, la más reciente pendiente (comportamiento v1).
 * "Confirmar" sobre una propiedad que el staff ya marcó inactiva/vendida/arrendada NO
 * confirma la visita ni avisa al cliente: escalación alta para que el asesor decida.
 */

export async function handleOwnerReply(
  deps: NotifierDeps,
  channel: ResolvedChannel,
  args: {
    tenantId: string
    phone: string
    replyTo: string
    action: OwnerAction
    appointmentId: string | null
    messageId: string
  },
): Promise<boolean> {
  const { tenantId } = args
  const d = digits(args.phone)
  const now = deps.integrations.clock.now()
  const say = (text: string) => channel.provider.sendText(args.replyTo, text).catch(() => null)

  type Outcome =
    | { kind: 'not_owner' }
    | { kind: 'no_appointment' }
    | { kind: 'skipped' }
    | { kind: 'property_unavailable'; title: string }
    | {
        kind: 'done'
        ownerName: string
        title: string
        clientPhone: string | null
        client: Recipient
        when: string
        appointmentId: string
      }

  const outcome = await deps.data.withTenant(botCtx(tenantId), async (tx): Promise<Outcome> => {
    const [owner] = await tx
      .select({ id: owners.id, name: owners.name })
      .from(owners)
      .where(
        and(
          eq(owners.tenantId, tenantId),
          or(
            sql`regexp_replace(${owners.phone}, '\\D', '', 'g') = ${d}`,
            sql`exists (select 1 from jsonb_array_elements(${owners.contactPhones}) e
                        where regexp_replace(e->>'phone', '\\D', '', 'g') = ${d})`,
          ),
        ),
      )
      .limit(1)
    if (!owner) return { kind: 'not_owner' }

    const conds = [
      eq(appointments.tenantId, tenantId),
      eq(properties.ownerId, owner.id),
      inArray(appointments.status, ACTIVE_APPOINTMENT_STATUSES),
    ]
    if (args.appointmentId) conds.push(eq(appointments.id, args.appointmentId))
    const [target] = await tx
      .select({ id: appointments.id })
      .from(appointments)
      .innerJoin(properties, eq(properties.id, appointments.propertyId))
      .where(and(...conds))
      .orderBy(desc(appointments.createdAt))
      .limit(1)
    if (!target) return { kind: 'no_appointment' }
    const detail = await loadAppointment(tx, target.id)
    if (!detail) return { kind: 'no_appointment' }
    const info = await tenantInfo(tx, tenantId)
    const when = formatWhen(detail.appt.scheduledAt, info?.settings.timezone ?? 'America/Bogota')
    const title = detail.property?.title ?? 'la propiedad'

    if (
      args.action === 'confirm' &&
      detail.property &&
      !isAvailableStatus(detail.property.status)
    ) {
      await createEscalationDedup(
        tx,
        tenantId,
        {
          leadId: detail.lead.id,
          propertyId: detail.property.id,
          reason: 'complex_question',
          reasonDetail: `Propietario ${owner.name} confirmó la visita a ${title} (cita ${target.id}), pero la propiedad ya no está activa (estado: ${detail.property.status}). La visita NO se confirmó: cancélala o reubica al cliente.`,
          priority: 'high',
          origin: 'automatic',
        },
        now,
      )
      return { kind: 'property_unavailable', title }
    }
    if (args.action === 'confirm') {
      const row = await transitionAppointment(
        tx,
        target.id,
        ['pending_approval', 'scheduled'],
        'confirmed',
      )
      if (!row) return { kind: 'skipped' }
      await emitDomainEvent(tx, tenantId, 'appointment.confirmed', {
        appointmentId: target.id,
        by: 'owner',
      })
    } else {
      // cancelada por el propietario; tardía si faltaban menos de `late_cancel_hours`.
      const { scheduling } = (await readPublishedAssistantConfig(tx, tenantId)).config.nodes
      const cancel = cancellationFields(
        detail.appt.scheduledAt,
        now,
        'owner',
        scheduling.late_cancel_hours,
      )
      const row = await transitionAppointment(
        tx,
        target.id,
        ACTIVE_APPOINTMENT_STATUSES,
        'cancelled',
        { ...cancel, approvalToken: null },
      )
      if (!row) return { kind: 'skipped' }
      const reason =
        args.action === 'reschedule'
          ? `Propietario ${owner.name} solicita reprogramar`
          : `Propietario ${owner.name} marca la propiedad como no disponible`
      await appendNote(tx, target.id, `Cancelada por propietario: ${reason}`)
      await emitDomainEvent(tx, tenantId, 'appointment.cancelled', {
        appointmentId: target.id,
        by: 'owner',
        reason,
        late: cancel.cancelledLate,
      })
      if (args.action === 'unavailable' && detail.property) {
        await tx
          .update(properties)
          .set({ status: 'inactive' })
          .where(eq(properties.id, detail.property.id))
        await emitDomainEvent(tx, tenantId, 'property.deactivated', {
          propertyId: detail.property.id,
          reason: 'owner_unavailable',
        })
        await requestExternalSync(tx, tenantId, 'property', detail.property.id)
        await publishEvent(tx, tenantId, 'property.updated', {
          id: detail.property.id,
          action: 'updated',
        })
      }
      await createEscalationDedup(
        tx,
        tenantId,
        {
          leadId: detail.lead.id,
          propertyId: detail.property?.id ?? null,
          reason: args.action === 'reschedule' ? 'user_request' : 'complex_question',
          reasonDetail:
            args.action === 'reschedule'
              ? `Propietario ${owner.name} solicita reprogramar la visita a ${title} (cita ${target.id} cancelada)`
              : `Propietario ${owner.name} marca ${title} como no disponible. Cita ${target.id} cancelada. Reubicar al cliente.`,
          priority: 'high',
          origin: 'automatic',
        },
        now,
      )
    }
    return {
      kind: 'done',
      ownerName: owner.name,
      title,
      clientPhone: detail.lead.phone,
      client: clientOf(detail.lead),
      when,
      appointmentId: target.id,
    }
  })

  if (outcome.kind === 'not_owner') return false
  await logStep(deps, {
    tenantId,
    step: 'owner_reply',
    status: outcome.kind === 'done' ? 'ok' : 'skipped',
    phone: args.phone,
    whatsappMsgId: args.messageId,
    details: { action: args.action, outcome: outcome.kind },
  })
  if (outcome.kind === 'no_appointment') {
    await say('No hay citas pendientes para tus propiedades en este momento.')
    return true
  }
  if (outcome.kind === 'skipped') return true
  if (outcome.kind === 'property_unavailable') {
    await say(
      `*${outcome.title}* ya no está activa en el sistema, así que la visita no se confirmó. Tu asesor fue notificado y se comunicará contigo.`,
    )
    return true
  }

  const { title, ownerName, clientPhone, client, when } = outcome
  // Cliente de WhatsApp: por el mismo canal (como siempre). Instagram/Messenger: por SU canal y
  // dentro de la ventana de 24 h (si no, el asesor recibe el aviso; ver notifier.ts).
  const tellClient = async (text: string) => {
    if (client.lead && client.lead.channel !== 'whatsapp') {
      await notify(deps, { tenantId, recipient: client, text }).catch(() => null)
      return
    }
    if (clientPhone) await channel.provider.sendText(clientPhone, text).catch(() => null)
  }
  if (args.action === 'confirm') {
    await say(`Visita confirmada para *${title}*. El cliente ha sido notificado.`)
    await tellClient(
      `¡Buenas noticias! 🎉 El propietario *${ownerName}* confirmó tu visita a *${title}*.\n\n📅 Fecha: ${when}\n\n¡Te esperamos!`,
    )
  } else if (args.action === 'reschedule') {
    await say(
      `La visita a *${title}* fue cancelada. Tu asesor se comunicará contigo para reprogramarla.`,
    )
    await tellClient(
      `El propietario necesita reprogramar tu visita a *${title}*. Un asesor te contactará pronto para coordinar una nueva fecha.`,
    )
  } else {
    await say(
      `*${title}* fue marcada como no disponible. La visita pendiente se canceló y tu asesor fue notificado.`,
    )
    await tellClient(
      `Lamentablemente, *${title}* ya no está disponible y tu visita fue cancelada. Un asesor te contactará para mostrarte otras opciones.`,
    )
  }
  return true
}

import {
  MAX_CLIENT_NOTICES_PER_APPOINTMENT,
  MAX_CLIENT_NOTICES_PER_DAY,
} from '@inmobiliaria/contracts'
import { and, count, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm'
import { appointments, notificationLogs } from '../../../db/schema'
import { JOB_NAMES } from '../../../integrations/runtime'
import { formatWhen, type TemplateMessage } from '../../../integrations/whatsapp'
import { contactHashKeys } from '../../data-rights/contact-hash'
import { nextContactTime, withinContactHours } from '../contact-hours'
import { hasNoContact, leadIdentities } from '../no-contact'
import { type NotifierDeps, notify } from '../notifier'
import { botCtx } from '../store'

/*
 * ANTI-SPAM de los avisos que la INMOBILIARIA inicia sobre una cita (ASISTENTE-CONFIGURABLE.md
 * §8): recordatorios 24 h / 1 h y cambios hechos por el equipo o el propietario. Las respuestas del
 * asistente dentro de la conversación NO pasan por aquí. Reglas, en orden:
 *  1. franja de la Ley 2300 en la hora de la inmobiliaria (con festivos de Colombia);
 *  2. nunca a un contacto excluido (incluye "no me escriban", `opt_out`, y las revocaciones);
 *  3. máximo 2 avisos proactivos por cliente al día (24 h móviles; el correo no cuenta);
 *  4. máximo 3 por cita: reclamo ATÓMICO de `client_notices_sent` (dos workers no lo pasan).
 * Si no se puede, el llamador NO le escribe al cliente y deja la traza para el asesor.
 * un aviso de CAMBIO (`notifyClientGuarded`) que solo choca con la franja se REPROGRAMA para
 * la siguiente hora permitida (trabajo `client-notice-deferred`, `deferred-notice.ts`) si esa hora
 * llega antes de la visita; el asesor sabe a qué hora saldrá. Los recordatorios no se aplazan: su
 * hora ya se calcula dentro de la franja (`reminder-plan.ts`).
 */

export type ClientNoticeBlock = 'hours' | 'excluded' | 'daily_cap' | 'appointment_cap'

export const CLIENT_NOTICE_BLOCK_TEXT: Record<ClientNoticeBlock, string> = {
  hours: 'fuera del horario permitido para escribirle (Ley 2300: lun–vie 7–19 h, sáb 8–15 h)',
  excluded: 'el cliente pidió no recibir mensajes',
  daily_cap: 'el cliente ya recibió 2 avisos hoy (límite contra spam)',
  appointment_cap: 'esta cita ya tuvo 3 avisos al cliente (límite contra spam)',
}

export interface ClientNoticeTarget {
  tenantId: string
  appointmentId: string
  lead: {
    id: string
    phone: string | null
    /** dirección de WhatsApp (teléfono o LID/BSUID si está oculto); si falta, `phone`. */
    address?: string | null
    channel: string
    channelUserId: string | null
  }
  timezone: string
  country: string
  now: Date
}

const addressOf = (lead: ClientNoticeTarget['lead']) => lead.address ?? lead.phone

/** Reglas 1–3 (sin efectos). `null` = se puede. */
export async function clientNoticeBlock(
  deps: NotifierDeps,
  t: ClientNoticeTarget,
): Promise<ClientNoticeBlock | null> {
  if (!withinContactHours(t.now, { timeZone: t.timezone, country: t.country })) return 'hours'
  // por todas sus identidades (teléfono, LID/BSUID, Instagram/Messenger).
  const ids = leadIdentities(t.lead)
  const keys = contactHashKeys(deps.env)
  return deps.data.withSystem(async (tx) => {
    if (await hasNoContact(tx, t.tenantId, ids, keys)) return 'excluded'
    const leadAppointments = tx
      .select({ id: appointments.id })
      .from(appointments)
      .where(eq(appointments.leadId, t.lead.id))
    const [row] = await tx
      .select({ n: count() })
      .from(notificationLogs)
      .where(
        and(
          eq(notificationLogs.tenantId, t.tenantId),
          eq(notificationLogs.recipientType, 'client'),
          eq(notificationLogs.status, 'sent'),
          ne(notificationLogs.channel, 'email'),
          gt(notificationLogs.createdAt, new Date(t.now.getTime() - 24 * 3600_000)),
          // Por su teléfono; sin teléfono (Instagram/Messenger), los avisos de SUS citas (los del
          // propietario llevan el teléfono del propietario y no cuentan).
          addressOf(t.lead)
            ? eq(notificationLogs.recipientPhone, addressOf(t.lead) ?? '')
            : and(
                isNull(notificationLogs.recipientPhone),
                inArray(notificationLogs.relatedId, leadAppointments),
              ),
        ),
      )
    return (row?.n ?? 0) >= MAX_CLIENT_NOTICES_PER_DAY ? 'daily_cap' : null
  })
}

/** Reglas 1–4: si se puede, RESERVA uno de los 3 avisos de la cita (devolver con `release`). */
export async function claimClientNotice(
  deps: NotifierDeps,
  t: ClientNoticeTarget,
): Promise<ClientNoticeBlock | null> {
  const blocked = await clientNoticeBlock(deps, t)
  if (blocked) return blocked
  const claimed = await deps.data.withTenant(botCtx(t.tenantId), (tx) =>
    tx
      .update(appointments)
      .set({ clientNoticesSent: sql`${appointments.clientNoticesSent} + 1` })
      .where(
        and(
          eq(appointments.id, t.appointmentId),
          lt(appointments.clientNoticesSent, MAX_CLIENT_NOTICES_PER_APPOINTMENT),
        ),
      )
      .returning({ id: appointments.id }),
  )
  return claimed.length > 0 ? null : 'appointment_cap'
}

export interface GuardedClientNotice {
  tenantId: string
  appointmentId: string
  lead: ClientNoticeTarget['lead'] & { name: string | null; contactChannelId: string | null }
  timezone: string
  country: string
  text: string
  /** plantilla `cita_cambio` (Meta fuera de 24 h); su `fallbackText` es `text`. */
  template?: TemplateMessage
  /** Asesor del lead: si no se le puede escribir al cliente, se le pide avisarle (nunca silencio). */
  advisor: {
    phone: string | null
    name: string
    email: string | null
    type: 'agent' | 'admin'
  } | null
  /**
   * estado de la cita cuando se pidió el aviso (ISO). Con él, fuera de la franja el aviso se
   * reprograma; si la cita cambia antes de enviarlo, ese aviso ya no aplica (otro lo reemplaza).
   */
  appointment?: { status: string; scheduledAt: string }
  /** veces que ya se reprogramó (tope `MAX_NOTICE_DEFERRALS`). */
  deferrals?: number
}

export const MAX_NOTICE_DEFERRALS = 3

/**
 * Aviso de un CAMBIO hecho por el equipo o el propietario (agendada desde el panel, confirmada,
 * reprogramada o cancelada por ellos) con el anti-spam completo. `true` = entregado al cliente.
 */
export async function notifyClientGuarded(
  deps: NotifierDeps,
  n: GuardedClientNotice,
): Promise<boolean> {
  const blocked = await claimClientNotice(deps, {
    tenantId: n.tenantId,
    appointmentId: n.appointmentId,
    lead: n.lead,
    timezone: n.timezone,
    country: n.country,
    now: deps.integrations.clock.now(),
  })
  if (!blocked) {
    const r = await notify(deps, {
      tenantId: n.tenantId,
      recipient: {
        phone: addressOf(n.lead),
        name: n.lead.name ?? 'Cliente',
        type: 'client',
        lead: {
          id: n.lead.id,
          channel: n.lead.channel,
          channelUserId: n.lead.channelUserId,
          contactChannelId: n.lead.contactChannelId,
        },
      },
      text: n.text,
      ...(n.template ? { template: n.template } : {}),
      related: { type: 'appointment', id: n.appointmentId },
    })
    if (r.whatsapp) return true
    await releaseClientNotice(deps, n.tenantId, n.appointmentId)
    // tampoco en silencio si el canal no lo entregó (plantilla sin aprobar, canal caído).
    await tellAdvisor(deps, n, 'el canal no lo entregó')
    return false
  }
  if (blocked === 'hours' && (await deferClientNotice(deps, n))) return false
  await tellAdvisor(deps, n, CLIENT_NOTICE_BLOCK_TEXT[blocked])
  return false
}

/**
 * fuera de la franja, el aviso queda programado para la siguiente hora permitida (si llega
 * antes de la visita y no se ha reprogramado ya `MAX_NOTICE_DEFERRALS` veces). `false` = no se
 * pudo programar: el llamador le pasa el texto al asesor, como antes.
 */
async function deferClientNotice(deps: NotifierDeps, n: GuardedClientNotice): Promise<boolean> {
  const deferrals = n.deferrals ?? 0
  if (!n.appointment || deferrals >= MAX_NOTICE_DEFERRALS) return false
  const now = deps.integrations.clock.now()
  const at = nextContactTime(now, { timeZone: n.timezone, country: n.country })
  if (at.getTime() >= Date.parse(n.appointment.scheduledAt)) return false
  const job: DeferredClientNoticeJob = { notice: { ...n, deferrals: deferrals + 1 } }
  await deps.integrations.queue.send(
    JOB_NAMES.clientNoticeDeferred,
    { ...job },
    {
      startAfterSeconds: Math.max(1, Math.ceil((at.getTime() - now.getTime()) / 1000)),
      // Un reintento del evento no programa el mismo aviso dos veces.
      singletonKey: `${n.appointmentId}:${n.appointment.status}:${n.appointment.scheduledAt}:${deferrals}`,
    },
  )
  if (n.advisor) {
    await notify(deps, {
      tenantId: n.tenantId,
      recipient: n.advisor,
      text: deferredClientText(n.lead.name, formatWhen(at, n.timezone), n.text),
      related: { type: 'appointment', id: n.appointmentId },
    })
  }
  return true
}

/** Carga del trabajo diferido (JSON: fechas en ISO). */
export interface DeferredClientNoticeJob {
  notice: GuardedClientNotice
}

/** Aviso al EQUIPO: el mensaje al cliente quedó programado (Ley 2300), no hace falta reenviarlo. */
export function deferredClientText(name: string | null, when: string, clientText: string) {
  const client = name ?? 'el cliente'
  return [
    `⏰ *Mensaje para ${client} programado*`,
    `Ahora está fuera del horario permitido para escribirle (Ley 2300: lun–vie 7–19 h, sáb 8–15 h). Saldrá solo el ${when}.`,
    `No hace falta reenviarlo. Este es el texto que le llegará a ${client} (no es para el equipo):`,
    '',
    clientText.slice(0, 500),
  ].join('\n')
}

/**
 * Aviso al EQUIPO cuando un mensaje para el cliente no salió. Deja claro que el texto citado es
 * para el cliente (no para el equipo) y que se reenvía solo si hace falta.
 */
export function undeliveredClientText(name: string | null, why: string, clientText: string) {
  const client = name ?? 'el cliente'
  return [
    `⏸️ *Mensaje para ${client} sin enviar*`,
    `No salió porque ${why}.`,
    `Si hace falta, reenvíaselo tú. Este es el texto que iba para ${client} (no es para el equipo):`,
    '',
    clientText.slice(0, 500),
  ].join('\n')
}

async function tellAdvisor(deps: NotifierDeps, n: GuardedClientNotice, why: string) {
  if (!n.advisor) return
  await notify(deps, {
    tenantId: n.tenantId,
    recipient: n.advisor,
    text: undeliveredClientText(n.lead.name, why, n.text),
    related: { type: 'appointment', id: n.appointmentId },
  })
}

/** Devuelve el aviso reservado si al final no se entregó (canal caído). */
export async function releaseClientNotice(
  deps: NotifierDeps,
  tenantId: string,
  appointmentId: string,
): Promise<void> {
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .update(appointments)
      .set({ clientNoticesSent: sql`greatest(${appointments.clientNoticesSent} - 1, 0)` })
      .where(eq(appointments.id, appointmentId)),
  )
}

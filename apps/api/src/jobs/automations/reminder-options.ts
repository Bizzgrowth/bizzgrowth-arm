import {
  APPT_CONFIRM_OPTIONS,
  apptConfirmOptionId,
  apptRescheduleOptionId,
} from '@inmobiliaria/contracts'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { conversations, notificationLogs } from '../../db/schema'
import { loadMenusConfig } from '../../modules/messaging/menus/config'
import { deliverMenu } from '../../modules/messaging/menus/send'
import { windowOpen } from '../../modules/messaging/pipeline/resume-gates'
import { activeConversation, botCtx } from '../../modules/messaging/store'
import type { ResolvedChannel } from '../../modules/whatsapp/channels'
import type { ReminderRow } from './reminder-client'
import type { JobDeps } from './shared'

/*
 * Confirmación con «Sí, voy» / «Reprogramar» (nodo Recordatorios › `offer_reschedule`,
 * apagado por defecto). Es el MISMO recordatorio con confirmación (no un mensaje más): solo cambia
 * cómo se pregunta. Sale como mensaje con opciones cuando la vía lo permite:
 *  - QR (Evolution): menú numerado («1. Sí, voy · 2. Reprogramar»);
 *  - API oficial DENTRO de la ventana de 24 h: botones reales.
 * Fuera de la ventana de Meta (o Twilio, Instagram, Messenger) no hay plantilla aprobada con
 * «Reprogramar»: devuelve `null` y sale la plantilla aprobada SÍ/NO de siempre (no se inventan
 * plantillas). La elección se interpreta con el parseo de menús (`menus/resolve.ts`) y la registra
 * `attendance.ts`. Queda en el chat como aviso automático y en `notification_logs` (topes).
 */

const NOTICE = 'recordatorio_confirmar_opciones'
/** El menú vale hasta la visita (y un poco más): después ya no tiene sentido elegir. */
const GRACE_MINUTES = 60

export interface OptionsReminder {
  channel: ResolvedChannel | null
  now: Date
  /** Texto del recordatorio (dirección y fecha), sin la pregunta SÍ/NO. */
  body: string
}

async function inWindow(deps: JobDeps, tenantId: string, leadId: string, o: OptionsReminder) {
  if (!o.channel) return false
  const provider = o.channel.row.provider
  if (provider === 'evolution') return true
  if (provider !== 'meta') return false
  const [conv] = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    tx
      .select()
      .from(conversations)
      .where(and(eq(conversations.leadId, leadId), isNull(conversations.deletedAt)))
      .orderBy(desc(conversations.lastInboundAt))
      .limit(1),
  )
  return Boolean(conv && windowOpen(o.channel, conv, 'whatsapp', o.now))
}

/** `null` = la vía no permite el menú (sale la plantilla); `true`/`false` = entregado o no. */
export async function remindWithOptions(
  deps: JobDeps,
  tenantId: string,
  row: ReminderRow,
  o: OptionsReminder,
): Promise<boolean | null> {
  const address = row.lead.address
  if (!o.channel || !address || !(await inWindow(deps, tenantId, row.lead.id, o))) return null
  const channel = o.channel
  const id = row.appt.id
  const config = await loadMenusConfig(deps, tenantId)
  const conv = await deps.data.withTenant(botCtx(tenantId), (tx) =>
    activeConversation(tx, tenantId, row.lead.id),
  )
  const minutes = Math.max(
    GRACE_MINUTES,
    Math.ceil((row.appt.scheduledAt.getTime() - o.now.getTime()) / 60_000) + GRACE_MINUTES,
  )
  const res = await deliverMenu(deps, channel, {
    tenantId,
    leadId: row.lead.id,
    conversationId: conv.id,
    phone: address,
    to: address,
    menu: {
      body: `${o.body}\n\n¿Confirmas tu asistencia?`,
      kind: 'buttons',
      options: [
        { id: apptConfirmOptionId(id), title: APPT_CONFIRM_OPTIONS.yes },
        { id: apptRescheduleOptionId(id), title: APPT_CONFIRM_OPTIONS.reschedule },
      ],
    },
    intro: '¿Confirmas tu asistencia?',
    source: 'appointment_confirmation',
    config: { ...config, expires_minutes: minutes },
    details: { automatic: true, notice: NOTICE, appointmentId: id },
  })
  const ok = res.ok || Boolean(res.queued)
  try {
    await deps.data.withSystem((tx) =>
      tx.insert(notificationLogs).values({
        tenantId,
        channel: channel.row.provider === 'meta' ? 'meta_whatsapp' : 'evolution_whatsapp',
        templateName: NOTICE,
        recipientPhone: address,
        recipientName: row.lead.name ?? 'Cliente',
        recipientType: 'client',
        relatedType: 'reminder',
        relatedId: id,
        status: ok ? 'sent' : 'failed',
        metaMessageId: res.messageId,
      }),
    )
  } catch (err) {
    deps.logger.warn({ err }, 'no se pudo registrar el recordatorio con opciones')
  }
  return ok
}

import { LEGAL_DOCUMENTS, messagingNoticeText } from '@inmobiliaria/contracts'
import { desc } from 'drizzle-orm'
import { consentRecords } from '../../db/schema'
import { recordConsent } from '../consents/record'
import { leadConsentsWhere } from '../consents/subjects'
import type { ResolvedChannel } from '../whatsapp/channels'
import { deliverText } from './pipeline/delivery'
import type { PipelineDeps } from './pipeline/shared'
import type { Turn } from './pipeline/turn'
import { botCtx } from './store'

/*
 * Aviso de privacidad del asistente (Ley 1581 art. 12 y Decreto 1377 de 2013 art. 7 y 14).
 * La PRIMERA vez que el asistente va a responder a un cliente (WhatsApp, Instagram o Messenger)
 * le envía, antes de la respuesta, quién trata sus datos, para qué (con apoyo de IA), sus
 * derechos y el enlace al aviso de privacidad; seguir conversando es la conducta inequívoca que
 * autoriza el tratamiento. Queda la evidencia (`messaging_notice`) con la versión del texto.
 * No se repite si el lead ya tiene cualquier autorización registrada (p. ej. la del portal),
 * salvo que la última sea una REVOCATORIA (si el equipo lo vuelve a incluir y escribe de
 * nuevo, se le informa otra vez antes de seguir).
 * Si el envío falla no se registra nada: se intenta de nuevo en el siguiente turno.
 * se decide ANTES de llamar a la IA (`privacyNoticeDue`, la IA lo sabe por
 * `conversation.privacy_notice_sent` y no lo repite) pero se ENVÍA solo si la IA respondió
 * (`sendPrivacyNotice`): si la IA falla, al cliente no le llega nada.
 */
export async function privacyNoticeDue(
  deps: PipelineDeps,
  turn: Pick<Turn, 'job' | 'lead'>,
): Promise<boolean> {
  if (!deps.env.BOT_PRIVACY_NOTICE) return false
  const { job, lead } = turn
  const [last] = await deps.data.withTenant(botCtx(job.tenantId), (tx) =>
    tx
      .select({ purpose: consentRecords.purpose })
      .from(consentRecords)
      .where(leadConsentsWhere(lead.id))
      .orderBy(desc(consentRecords.createdAt), desc(consentRecords.id))
      .limit(1),
  )
  return !last || last.purpose === 'revocation'
}

/** Envía el aviso y deja la evidencia. `true` si salió. */
export async function sendPrivacyNotice(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  turn: Pick<Turn, 'job' | 'lead' | 'conv' | 'info'>,
): Promise<boolean> {
  const { job, lead, conv, info } = turn
  const { tenantId } = job
  const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}${LEGAL_DOCUMENTS.notice.path}`
  const res = await deliverText(deps, channel, {
    tenantId,
    leadId: lead.id,
    conversationId: conv.id,
    phone: job.phone,
    to: job.replyTo,
    text: messagingNoticeText(info.name, link),
    // una línea, sin tarjeta del enlace (la tarjeta lo volvía un «mega mensaje»).
    linkPreview: false,
  })
  if (!res.ok) return false
  await deps.data.withTenant(botCtx(tenantId), (tx) =>
    recordConsent(tx, {
      tenantId,
      subjectType: 'lead',
      subjectId: lead.id,
      purpose: 'messaging_notice',
      channel: job.channelType ?? 'whatsapp',
    }),
  )
  return true
}

import type { ChannelType } from '@inmobiliaria/contracts'
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import { conversations, messages } from '../../db/schema'
import {
  META_PAGE_INBOX_APP_ID,
  plainText,
  splitText,
  TEXT_LIMIT,
} from '../../integrations/meta-messaging'
import { JOB_NAMES } from '../../integrations/runtime'
import type { ResolvedChannel } from '../whatsapp/channels'
import type { InboundJob, PipelineDeps } from './pipeline'
import { firstDelivery } from './pipeline/inbound-media'
import { jobIdentity } from './pipeline/shared'
import { botCtx, findLeadByIdentity, logStep } from './store'

/*
 * ¿Un eco (`fromMe` de WhatsApp por QR, `is_echo` de Instagram/Messenger) lo envió la
 * PLATAFORMA (asistente, panel, automatización) o una PERSONA desde la app del celular?
 *
 *  1. `app_id` de nuestra app (Meta) → propio; el de la bandeja de la página → persona.
 *  2. Id del mensaje = el id que devolvió el proveedor al enviarlo (`messages.whatsapp_message_id`)
 *     → propio.
 *  3. Texto COMPLETO (normalizado: formato, espacios y mayúsculas) de un envío reciente de la
 *     plataforma a ESE chat → propio. Cuenta como «envío completo»: el contenido, el pie de foto,
 *     cada trozo en que Instagram/Messenger parten un texto largo y el menú numerado (cuerpo +
 *     opciones). Nunca por subcadena: «280 millones» escrito desde el celular no es eco de «…cuesta
 *     280 millones.» (antes se descartaba con `includes`: ni Bandeja, ni pausa de la IA).
 *  4. Sin coincidencia pero con un envío de la plataforma en vuelo en ese chat (salió hace segundos
 *     o sigue sin id) → se vuelve a mirar UNA vez en `ECHO_RECHECK_SECONDS` (el eco puede llegar
 *     antes de que se guarde el id: fotos del álbum, nota de voz). Si sigue sin coincidir, persona.
 */

/** Minutos hacia atrás en que un envío de la plataforma explica un eco por su texto. */
const OWN_ECHO_WINDOW_MS = 15 * 60_000
/** Espera antes de mirar de nuevo un eco que pudo llegar antes que el id de su envío. */
export const ECHO_RECHECK_SECONDS = 10

export type EchoVerdict = 'own' | 'person' | 'recheck'

/** Texto comparable: sin formato de WhatsApp, espacios colapsados y en minúsculas. */
export const normEcho = (s: string) => plainText(s).replace(/\s+/g, ' ').trim().toLowerCase()

/** Lo que se guardó de un envío de la plataforma (fila de `messages`). */
export interface SentRow {
  content: string
  media: unknown
  details: unknown
}

const captionOf = (media: unknown): string | null => {
  const c = media && typeof media === 'object' ? (media as { caption?: unknown }).caption : null
  return typeof c === 'string' && c.trim() ? c : null
}

const isNumberedMenu = (details: unknown): boolean => {
  const menu = details && typeof details === 'object' ? (details as { menu?: unknown }).menu : null
  return Boolean(
    menu && typeof menu === 'object' && (menu as { kind?: unknown }).kind === 'numbered',
  )
}

/**
 * ¿El texto del eco (ya normalizado) es un envío COMPLETO de esta fila? Igual al contenido o al pie
 * de foto; en Instagram/Messenger, igual a uno de los trozos del texto largo (`splitText`, el mismo
 * corte del proveedor); en un menú numerado, el cuerpo guardado completo seguido de las opciones.
 */
export function sameAsSent(echo: string, row: SentRow, channelType: ChannelType): boolean {
  if (!echo) return false
  const full = normEcho(row.content)
  if (echo === full) return true
  const caption = captionOf(row.media)
  if (caption && echo === normEcho(caption)) return true
  if (channelType === 'instagram' || channelType === 'messenger') {
    const parts = splitText(plainText(row.content), TEXT_LIMIT[channelType])
    if (parts.length > 1 && parts.some((p) => normEcho(p) === echo)) return true
  }
  return Boolean(full) && isNumberedMenu(row.details) && echo.startsWith(`${full} `)
}

function identityOf(job: InboundJob) {
  if ((job.channelType ?? 'whatsapp') === 'whatsapp') {
    // el chat puede ser `…@lid` (número oculto): se busca por teléfono, LID o alias.
    return { channel: 'whatsapp' as const, identity: jobIdentity(job) }
  }
  return {
    channel: job.channelType === 'messenger' ? ('messenger' as const) : ('instagram' as const),
    userId: job.from,
  }
}

export async function echoVerdict(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<EchoVerdict> {
  const appId = job.echo?.appId ?? null
  const creds = channel?.runtime.credentials ?? null
  const ourApps = new Set(
    [
      typeof creds?.appId === 'string' ? creds.appId : null,
      deps.env.META_APP_ID ?? null,
      deps.env.INSTAGRAM_APP_ID ?? null,
    ].filter((v): v is string => Boolean(v)),
  )
  if (appId && ourApps.has(appId)) return 'own'
  if (appId === META_PAGE_INBOX_APP_ID) return 'person'

  return deps.data.withTenant(botCtx(job.tenantId), async (tx) => {
    if (job.messageId) {
      const [byId] = await tx
        .select({ id: messages.id })
        .from(messages)
        .where(
          and(eq(messages.tenantId, job.tenantId), eq(messages.whatsappMessageId, job.messageId)),
        )
        .limit(1)
      if (byId) return 'own'
    }
    // Lead de ese IGSID/PSID (o teléfono en WhatsApp), también si se fusionó con otro.
    const found = await findLeadByIdentity(tx, job.tenantId, identityOf(job))
    if (!found) return 'person'
    const since = new Date(deps.integrations.clock.now().getTime() - OWN_ECHO_WINDOW_MS)
    const recent = await tx
      .select({
        role: messages.role,
        content: messages.content,
        media: messages.media,
        details: messages.details,
        providerId: messages.whatsappMessageId,
        status: messages.deliveryStatus,
        human: messages.humanViaProvider,
        fresh: sql<boolean>`${messages.createdAt} >= now() - interval '30 seconds'`,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(conversations.tenantId, job.tenantId),
          eq(conversations.leadId, found.lead.id),
          inArray(messages.role, ['assistant', 'system', 'user']),
          gte(messages.createdAt, since),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(30)
    const sent = recent.filter((r) => r.role !== 'user' && !r.human)
    const text = normEcho(job.text)
    const channelType = job.channelType ?? 'whatsapp'
    if (sent.some((r) => sameAsSent(text, r, channelType))) return 'own'
    if (!job.messageId || job.echoRecheck) return 'person'
    // ¿Hay un envío en vuelo cuyo id aún no está guardado? (salió hace segundos o sigue pendiente)
    const inFlight = sent.some((r) => r.fresh || (r.providerId === null && r.status === 'pending'))
    // Adjunto sin texto: solo el id lo explica; si el chat está activo, se espera ese id.
    const activeChat = !text && recent.some((r) => r.fresh)
    return inFlight || activeChat ? 'recheck' : 'person'
  })
}

/**
 * Corta el eco si lo envió la plataforma (traza `own_echo`) o lo reprograma para mirarlo de nuevo
 * (traza `echo_recheck`). `false` = lo escribió una persona: se registra como mensaje del asesor.
 */
export async function skipOwnEcho(
  deps: PipelineDeps,
  channel: ResolvedChannel | null,
  job: InboundJob,
): Promise<boolean> {
  const verdict = await echoVerdict(deps, channel, job)
  if (verdict === 'person') return false
  if (verdict === 'recheck') {
    await deps.integrations.queue.send(
      JOB_NAMES.inbound,
      { ...job, echoRecheck: true },
      { startAfterSeconds: ECHO_RECHECK_SECONDS },
    )
  }
  await logStep(deps, {
    tenantId: job.tenantId,
    phone: job.from,
    whatsappMsgId: job.messageId,
    step: 'received',
    status: 'skipped',
    details: { reason: verdict === 'own' ? 'own_echo' : 'echo_recheck' },
  })
  return true
}

/** El eco reprogramado ya pasó por la deduplicación la primera vez: no se descarta como repetido. */
export const firstEchoDelivery = (deps: PipelineDeps, job: InboundJob) =>
  job.echoRecheck ? Promise.resolve(true) : firstDelivery(deps, job)

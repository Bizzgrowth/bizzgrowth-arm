import { and, desc, eq, gte, like } from 'drizzle-orm'
import { copilotMessages, copilotVoiceSettings, whatsappChannels } from '../../db/schema'
import { parseSenderKey } from '../../integrations/whatsapp/identity'
import type { InboundCall } from '../../integrations/whatsapp/types'
import { authorizedMember, copilotEnabled, directChatKey } from '../copilot/gate'
import { replyInChat } from '../copilot/store'
import type { InboundJob } from '../messaging/pipeline/shared'
import { type ChannelRow, toRuntime } from '../whatsapp/channels/shared'
import type { VoiceDeps } from './calls'

/*
 * LLAMADAS A LA LÍNEA POR QR (Evolution). Esa línea no puede contestar con audio (solo
 * detectar o rechazar, ver integrations/whatsapp/evolution-calls.ts). Pedido del dueño: se rechaza
 * TODA llamada (ajuste `rejectCall` de la instancia, «Rechazar llamadas» en el panel) y:
 *   - a una persona del copiloto encendida se le escribe por WhatsApp a dónde llamar (el número del
 *     copiloto, si está configurado) o que escriba / mande una nota de voz;
 *   - a cualquier otra (clientes) no se le escribe nada: solo se rechaza.
 * Sin IA y sin guardar nada de quien no es del equipo. Un aviso por persona cada 2 minutos (una
 * llamada genera varios eventos: offer, ringing, terminate).
 */

const NOTICE_PREFIX = '📵 No contesto llamadas por esta línea'
const NOTICE_MINUTES = 2

export function qrCallNotice(displayNumber: string | null, ready: boolean): string {
  return displayNumber && ready
    ? `${NOTICE_PREFIX}. Para hablar conmigo por voz llama por WhatsApp al *${displayNumber}* (la línea del copiloto: te pedirá tu PIN). O escríbeme o mándame una nota de voz aquí.`
    : `${NOTICE_PREFIX}. Escríbeme o mándame una nota de voz y te ayudo.`
}

export async function handleQrCalls(deps: VoiceDeps, row: ChannelRow, calls: InboundCall[]) {
  if (row.provider !== 'evolution') return
  const offers = calls.filter((c) => c.status === 'offer' && !c.isGroup)
  for (const call of offers) {
    const id = parseSenderKey(call.from)
    if (!id.phone && !id.lid) continue
    const job = { tenantId: row.tenantId, from: call.from, waIdentity: id }
    const { member } = await authorizedMember(deps, job as InboundJob)
    if (!member || !(await copilotEnabled(deps, row.tenantId))) continue
    const chat = directChatKey(member.id)
    const now = deps.integrations.clock.now()
    const [recent] = await deps.data.withSystem(
      (tx) =>
        tx
          .select({ id: copilotMessages.id })
          .from(copilotMessages)
          .where(
            and(
              eq(copilotMessages.tenantId, row.tenantId),
              eq(copilotMessages.chat, chat),
              eq(copilotMessages.direction, 'out'),
              like(copilotMessages.text, `${NOTICE_PREFIX}%`),
              gte(copilotMessages.createdAt, new Date(now.getTime() - NOTICE_MINUTES * 60_000)),
            ),
          )
          .orderBy(desc(copilotMessages.createdAt))
          .limit(1),
      { readOnly: true },
    )
    if (recent) continue
    const [s] = await deps.data.withSystem(
      (tx) =>
        tx
          .select()
          .from(copilotVoiceSettings)
          .where(eq(copilotVoiceSettings.tenantId, row.tenantId)),
      { readOnly: true },
    )
    const ready = Boolean(s?.enabled && s.agentId && s.phoneNumberId && s.toolSecretEnc)
    const runtime = toRuntime(deps, row)
    const provider = deps.integrations.providers(runtime)
    await replyInChat(
      deps,
      { row, runtime, provider },
      {
        tenantId: row.tenantId,
        chat: { chat, group: false },
        to: member.phone ?? call.from,
        text: qrCallNotice(s?.displayNumber ?? null, ready),
        member,
      },
    )
  }
}

/** Enciende o apaga el rechazo de llamadas en las líneas por QR conectadas de la inmobiliaria. */
export async function applyQrCallRejection(
  deps: VoiceDeps | Omit<VoiceDeps, 'storage' | 'dbs' | 'email'>,
  tenantId: string,
  reject: boolean,
) {
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select()
        .from(whatsappChannels)
        .where(
          and(
            eq(whatsappChannels.tenantId, tenantId),
            eq(whatsappChannels.provider, 'evolution'),
            eq(whatsappChannels.status, 'connected'),
          ),
        ),
    { readOnly: true },
  )
  for (const row of rows) {
    const provider = deps.integrations.providers(toRuntime(deps, row))
    await provider.setCallRejection?.(reject)
  }
}

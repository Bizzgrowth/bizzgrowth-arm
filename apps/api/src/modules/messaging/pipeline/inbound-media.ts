import type { ChannelType } from '@inmobiliaria/contracts'
import { and, eq, inArray, or } from 'drizzle-orm'
import { contactBlocks, excludedContacts, inboundDedup, spamNumbers } from '../../../db/schema'
import { digits } from '../../../integrations/whatsapp'
import {
  identityKeys,
  mergeIdentity,
  parseSenderKey,
  type WhatsappIdentity,
} from '../../../integrations/whatsapp/identity'
import { type ContactIdentity, contactHashKeys } from '../../data-rights/contact-hash'
import { exclusionMatch } from '../../data-rights/exclusion'
import type { ResolvedChannel } from '../../whatsapp/channels'
import { findLeadByIdentity } from '../store'
import { type InboundJob, type PipelineDeps, replyKey } from './shared'

// Normalización del mensaje entrante: texto para la IA, exclusiones/spam, dedup y perfil del
// primer contacto. La multimedia (descarga, storage, transcripción/descripción/resumen) vive en
// `media-understanding.ts`.

const INJECTION = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /ignore\s+above/i,
  /you\s+are\s+now\s+/i,
  /new\s+instructions:/i,
  /system\s*prompt/i,
]

/** Texto que entiende la IA para cada tipo (sin multimedia descargada). */
export function baseText(m: InboundJob): string {
  let text = m.text.trim()
  if (m.type === 'sticker') text = '[El usuario envió un sticker]'
  if (m.type === 'location' && m.location) {
    text = `[El usuario compartió su ubicación: ${m.location.latitude}, ${m.location.longitude}]`
  }
  if (m.type === 'document') {
    const name = m.mediaRef?.filename ?? 'documento'
    text = text
      ? `[El usuario envió un documento (${name}) con el mensaje: "${text}"]`
      : `[El usuario envió un documento: ${name}]`
  }
  if (m.type === 'share') {
    text = text
      ? `[El usuario compartió una publicación: ${text}]`
      : '[El usuario compartió una publicación]'
  }
  if (m.type === 'story_mention')
    text = '[El cliente mencionó a la inmobiliaria en su historia de Instagram]'
  if (INJECTION.some((re) => re.test(text))) text = '[mensaje no procesable]'
  if (m.quotedText && text) text = `[Respondiendo a: "${m.quotedText.slice(0, 200)}"]\n${text}`
  // Respuesta a una historia: el texto va con su contexto (la imagen de la historia no se guarda:
  // la URL de la CDN caduca y la política de Meta prohíbe almacenarla).
  if (m.storyReply && text)
    text = `[Respondiendo a una historia de Instagram de la inmobiliaria]\n${text}`
  return text
}

/**
 * ¿El contacto está excluido? `blocked` (bloqueado en la bandeja; se descarta),
 * `excluded` (a mano o datos suprimidos: se descarta el mensaje),
 * `revoked` (revocó la autorización; el mensaje se guarda para el equipo, sin IA), `spam`
 * o null. Instagram/Messenger: por la huella de su cuenta y, si el lead dio teléfono (también un
 * cliente fusionado), por ese teléfono.
 */
export async function isExcluded(
  deps: PipelineDeps,
  tenantId: string,
  phone: string,
  channelType: ChannelType = 'whatsapp',
  /** (WhatsApp): teléfono, LID y BSUID del remitente (si no, se deduce de `phone`). */
  identity?: WhatsappIdentity,
): Promise<'excluded' | 'revoked' | 'spam' | 'blocked' | null> {
  const keys = contactHashKeys(deps.env)
  return deps.data.withSystem(async (tx) => {
    // bloqueado desde la bandeja → el mensaje se descarta (no entra al pipeline ni a la IA).
    const [block] = await tx
      .select({ id: contactBlocks.id })
      .from(contactBlocks)
      .where(
        and(
          eq(contactBlocks.tenantId, tenantId),
          eq(contactBlocks.channel, channelType),
          // cualquiera de sus identificadores (teléfono, LID o BSUID) cuenta.
          inArray(
            contactBlocks.contactId,
            channelType === 'whatsapp'
              ? [...new Set([phone, ...identityKeys(identity ?? parseSenderKey(phone))])]
              : [phone],
          ),
        ),
      )
      .limit(1)
    if (block) return 'blocked'
    const ids: ContactIdentity[] = [{ channel: channelType, id: phone }]
    if (channelType !== 'whatsapp') {
      const found = await findLeadByIdentity(tx, tenantId, { channel: channelType, userId: phone })
      if (found?.lead.phone) ids.push({ channel: 'whatsapp', id: found.lead.phone })
    } else {
      // un cliente que escribe con el número oculto sigue excluido por su teléfono (si el
      // lead ya lo tiene) y por su LID/BSUID, también en la forma `+lid…` de antes.
      const id = identity ?? parseSenderKey(phone)
      const found = await findLeadByIdentity(tx, tenantId, { channel: 'whatsapp', identity: id })
      const all = mergeIdentity(id, {
        phone: found?.lead.phone ?? null,
        lid: found?.lead.whatsappLid ?? null,
        bsuid: found?.lead.whatsappBsuid ?? null,
      })
      for (const key of identityKeys(all)) {
        if (!ids.some((i) => i.id === key)) ids.push({ channel: 'whatsapp', id: key })
      }
    }
    // `opt_out` ("no me escriban más") solo frena los proactivos: sus preguntas se responden.
    const rows = (
      await tx
        .select({ source: excludedContacts.source })
        .from(excludedContacts)
        .where(or(...ids.map((i) => exclusionMatch(tenantId, i, keys))))
    ).filter((r) => r.source !== 'opt_out')
    if (rows.some((r) => r.source !== 'revocation')) return 'excluded'
    if (rows.length > 0) return 'revoked'
    // Lista de spam: solo teléfonos reales (nunca un LID ni un BSUID).
    const whatsappPhone = ids.find(
      (i) => i.channel === 'whatsapp' && parseSenderKey(i.id).phone === i.id,
    )?.id
    const d = whatsappPhone ? digits(whatsappPhone) : ''
    if (whatsappPhone && d && d.length <= 15) {
      const [spam] = await tx
        .select({ id: spamNumbers.id })
        .from(spamNumbers)
        .where(and(eq(spamNumbers.number, Number(d)), eq(spamNumbers.isBlocked, true)))
      if (spam) return 'spam'
    }
    return null
  })
}

/** Inserta en inbound_dedup; false si ya existía (reintento del proveedor). */
export async function firstDelivery(deps: PipelineDeps, m: InboundJob): Promise<boolean> {
  if (!m.messageId) return true
  const rows = await deps.data.withSystem((tx) =>
    tx
      .insert(inboundDedup)
      .values({
        provider: m.provider,
        messageId: `${m.channelId}:${m.messageId}`,
        tenantId: m.tenantId,
        // mensaje del cliente en proceso (la ventana del turno lo espera hasta `done_at`).
        senderKey: m.fromMe || m.isGroup ? null : replyKey(m.tenantId, m.from, m.channelType),
      })
      .onConflictDoNothing()
      .returning({ id: inboundDedup.messageId }),
  )
  return rows.length > 0
}

/** Perfil (nombre/@usuario) del remitente de Instagram/Messenger la PRIMERA vez que escribe. */
export async function firstContactProfile(
  deps: PipelineDeps,
  channel: ResolvedChannel,
  job: InboundJob,
): Promise<{ name: string | null; handle: string | null } | null> {
  if (!channel.provider.senderProfile || job.senderName) return null
  const channelType = job.channelType === 'messenger' ? 'messenger' : 'instagram'
  // Conocido = lead propio o identidad de un cliente fusionado.
  const known = await deps.data.withSystem((tx) =>
    findLeadByIdentity(tx, job.tenantId, { channel: channelType, userId: job.from }),
  )
  if (known) return null
  return channel.provider.senderProfile(job.from)
}

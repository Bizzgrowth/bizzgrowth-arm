import { randomUUID } from 'node:crypto'
import {
  type AttachmentKind,
  attachmentKindOf,
  INSTAGRAM_DOCUMENT_MIME,
  MESSAGING_CAPABILITIES,
  type Message,
  type MessageKind,
  type MessageMedia,
  sniffImageMime,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { conversations, tenants } from '../../db/schema'
import { EXT_BY_MIME } from '../../integrations/storage'
import { audit } from '../../lib/audit'
import { emitDomainEvent } from '../../lib/domain-events'
import { AppError, errors } from '../../lib/errors'
import { safeFileName } from '../../lib/file-name'
import type { Scope } from '../../lib/scope'
import { assertCanReply, loadForReply } from '../inbox/reply'
import { insertMessage, setBotPaused } from '../messaging/store'
import { readSettings } from '../settings/mappers'
import { decorateOne } from './decorate'
import { enqueueMessageMedia } from './inbound'
import { assertFeature, convAndLead, conversationVia, unsupported } from './via'

/*
 * `POST /v1/conversations/:id/attachments`: foto, video, documento, audio o nota de voz
 * desde el CRM, con pie de foto y cita. Reglas: la ventana de 24 h y el anti-spam de la
 * respuesta humana (`assertCanReply`), lo que la vía permite (tipo y tamaño de
 * `MESSAGING_CAPABILITIES`) y el tope propio de la inmobiliaria (Configuración › Bandeja).
 * El archivo se guarda PRIVADO en `<tenant>/whatsapp/out/`; el tipo real lo decide la firma (una
 * «foto» que no es foto se envía como documento). El envío lo hace el worker (outbox).
 */

type Deps = Pick<AppDeps, 'data' | 'integrations' | 'env' | 'cipher' | 'logger' | 'storage'>
const MB = 1024 * 1024

export interface AttachmentInput {
  file: File
  caption?: string | null
  voice?: boolean
  replyToId?: string | null
  durationMs?: number | null
}

/** Tipo de mensaje y MIME real a partir de los bytes y lo declarado. */
export function classifyUpload(
  bytes: Uint8Array,
  declared: string,
  voice: boolean,
): { kind: AttachmentKind; mime: string } {
  const image = sniffImageMime(bytes)
  if (image) return { kind: 'image', mime: image }
  const clean = (declared || 'application/octet-stream').split(';')[0]?.trim().toLowerCase() ?? ''
  const base = attachmentKindOf(clean)
  // Un "image/*" sin firma de imagen es otra cosa: va como documento (nunca se muestra).
  const kind = base === 'image' ? 'document' : base
  if (voice && kind === 'audio') return { kind: 'voice', mime: clean }
  if (voice) throw errors.validation('La nota de voz debe ser un audio')
  return {
    kind,
    mime: kind === 'document' && base === 'image' ? 'application/octet-stream' : clean,
  }
}

/** ¿Hace falta prepararlo en el servicio `media` antes de enviarlo (o para verlo)? */
function needsProcessing(kind: AttachmentKind, mime: string): boolean {
  if (kind === 'voice' || kind === 'audio') return true
  if (kind === 'image') return !['image/jpeg', 'image/png'].includes(mime)
  if (kind === 'video') return true
  return false
}

const PLACEHOLDER: Record<AttachmentKind, string> = {
  image: '[Foto]',
  video: '[Video]',
  audio: '[Audio]',
  voice: '[Nota de voz]',
  document: '[Documento]',
}

async function inboxLimitMb(_deps: Deps, scope: Scope): Promise<number> {
  const [t] = await scope.db.read((tx) =>
    tx
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, scope.auth.tenant.id)),
  )
  return readSettings(t?.settings).inbox.max_attachment_mb
}

export async function sendAttachmentMessage(
  deps: Deps,
  scope: Scope,
  conversationId: string,
  input: AttachmentInput,
): Promise<Message> {
  if (!deps.storage.configured) throw errors.notConfigured('Almacenamiento de archivos')
  const bytes = new Uint8Array(await input.file.arrayBuffer())
  if (bytes.byteLength === 0) throw errors.validation('El archivo está vacío')
  const { kind, mime } = classifyUpload(bytes, input.file.type, input.voice === true)

  // Vía y límites ANTES de guardar nada (la conversación ajena es 404 por RLS).
  const { conv, lead } = await scope.db.read((tx) => convAndLead(tx, conversationId))
  const via = await conversationVia(deps, scope.auth.tenant.id, conv, lead)
  assertFeature(via, kind)
  if (lead.channel === 'instagram' && kind === 'document') {
    if (!(INSTAGRAM_DOCUMENT_MIME as readonly string[]).includes(mime)) {
      throw unsupported('Instagram solo permite enviar documentos PDF.')
    }
  }
  const providerMax = via.provider ? MESSAGING_CAPABILITIES[via.provider].maxBytes[kind] : 16 * MB
  const ownMax = (await inboxLimitMb(deps, scope)) * MB
  const max = Math.min(providerMax, ownMax)
  if (bytes.byteLength > max) {
    throw new AppError(
      413,
      'PAYLOAD_TOO_LARGE',
      `El archivo supera el máximo permitido para este canal (${Math.floor(max / MB)} MB)`,
    )
  }

  const ext = EXT_BY_MIME[mime] ?? 'bin'
  const stored = await deps.storage.put(
    `${scope.auth.tenant.id}/whatsapp/out/${randomUUID()}.${ext}`,
    bytes,
    mime,
  )
  const caption = input.caption?.trim().slice(0, 1024) || null
  const media: MessageMedia = {
    url: stored.url,
    mime,
    size: bytes.byteLength,
    name: kind === 'document' ? safeFileName(input.file.name, 200) : null,
    width: null,
    height: null,
    durationMs: input.durationMs && input.durationMs > 0 ? Math.round(input.durationMs) : null,
    previewUrl: null,
    thumbUrl: null,
    posterUrl: null,
    playUrl: null,
    waveform: null,
    animated: false,
    voice: kind === 'voice',
    caption,
    transcript: null,
    sendUrl: null,
    status: needsProcessing(kind, mime) ? 'processing' : 'ready',
  }

  const row = await scope.db.run(async (tx) => {
    const locked = await loadForReply(tx, conversationId)
    const gate = await assertCanReply(tx, locked.conv, locked.lead, deps.integrations.clock.now())
    if (locked.conv.status === 'closed') {
      await tx.update(conversations).set({ status: 'active' }).where(eq(conversations.id, conv.id))
    }
    const saved = await insertMessage(tx, {
      tenantId: conv.tenantId,
      conversationId: conv.id,
      leadId: conv.leadId,
      role: 'assistant',
      content: caption ?? PLACEHOLDER[kind],
      senderUserId: scope.auth.userId,
      deliveryStatus: 'pending',
      channelId: gate.channelId,
      mediaUrl: stored.url,
      mediaType: kind === 'voice' ? 'audio' : kind,
      extra: {
        kind: kind satisfies MessageKind,
        media,
        replyToId: input.replyToId ?? null,
      },
    })
    if (!locked.conv.botPaused) {
      await setBotPaused(tx, locked.conv, true, 'agent_reply')
      await emitDomainEvent(tx, conv.tenantId, 'lead.bot_paused', {
        leadId: conv.leadId,
        conversationId: conv.id,
        reason: 'agent_reply',
      })
    }
    await emitDomainEvent(tx, conv.tenantId, 'message.outbound_requested', {
      conversationId: conv.id,
      messageId: saved.id,
      ...(gate.reopen ? { reopen: 'text' as const } : {}),
    })
    await audit(tx, scope, {
      action: 'message.attachment_sent',
      entity: 'message',
      entityId: saved.id,
      diff: { conversationId, kind, size: bytes.byteLength },
    })
    return saved
  })
  await enqueueMessageMedia(deps.integrations.queue, conv.tenantId, row.id, media)
  return scope.db.read((tx) => decorateOne(tx, scope, row))
}

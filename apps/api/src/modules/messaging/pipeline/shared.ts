import type { ChannelType } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import type { InboundMessage } from '../../../integrations/whatsapp'
import { parseSenderKey, type WhatsappIdentity } from '../../../integrations/whatsapp/identity'
import type { NotifierDeps } from '../notifier'

// Tipos de los trabajos de la cola y ayudantes comunes de los dos trabajos del pipeline.

export type PipelineDeps = NotifierDeps & Pick<AppDeps, 'storage' | 'dbs'>

/** Serialización del mensaje en la cola (las fechas viajan como texto). */
export type InboundJob = Omit<InboundMessage, 'timestamp'> & {
  timestamp: string
  /** eco reprogramado para mirarlo otra vez (su id pudo no estar guardado aún). */
  echoRecheck?: boolean
}

export interface ReplyJob {
  tenantId: string
  channelId: string
  conversationId: string
  leadId: string
  /** Identidad del contacto en el canal: teléfono (WhatsApp) o IGSID/PSID. */
  phone: string
  replyTo: string
  /** Tipo de canal (ausente = WhatsApp, trabajos encolados antes del cambio). */
  channelType?: ChannelType
  /**
   * `resume` = turno al devolverle el control al Empleado IA (ausente = escribió el cliente).
   * `retry` = reintento automático de un turno que se perdió (vigilante `reply-watchdog`).
   */
  origin?: 'resume' | 'retry'
}

/** `created_at` exacto (microsegundos) de un mensaje, como subconsulta. */
export const createdAtOf = (id: string) =>
  sql`(select m.created_at from public.messages m where m.id = ${id}::uuid)`

/**
 * Clave del buffer/lock de respuesta: por tenant y contacto. WhatsApp conserva `tenant:teléfono`;
 * Instagram/Messenger `tenant:canal:IGSID|PSID` (un mismo cliente en dos canales = dos claves).
 */
export const replyKey = (tenantId: string, contact: string, channelType?: ChannelType) =>
  !channelType || channelType === 'whatsapp'
    ? `${tenantId}:${contact}`
    : `${tenantId}:${channelType}:${contact}`

export function serializeInbound(m: InboundMessage): InboundJob {
  return { ...m, timestamp: m.timestamp.toISOString() }
}

/** Extensión de una URL de media en minúsculas (sin la consulta). */
export const extensionOf = (url: string) =>
  url.split(/[?#]/)[0]?.split('.').pop()?.toLowerCase() ?? ''

export type PropertyMedia = { property_id: string; urls: string[]; type: 'image' | 'video' }

/**
 * identidad de WhatsApp del remitente (teléfono, LID, BSUID). Los trabajos encolados antes
 *  no traen `waIdentity`: se deduce de la clave (`+57…`, `…@lid` o el `+lid…` de v1).
 */
export function jobIdentity(job: Pick<InboundJob, 'from' | 'waIdentity'>): WhatsappIdentity {
  const fromKey = parseSenderKey(job.from)
  const id = job.waIdentity
  return id
    ? {
        phone: id.phone ?? fromKey.phone,
        lid: id.lid ?? fromKey.lid,
        bsuid: id.bsuid ?? fromKey.bsuid,
      }
    : fromKey
}

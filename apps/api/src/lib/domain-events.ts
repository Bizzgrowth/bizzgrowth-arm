import type {
  ExternalSyncEntity,
  LeadSource,
  LeadStatus,
  PropertyStatus,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { Tx } from '../db/client'
import { outboxEvents } from '../db/schema'

/**
 * Eventos de dominio (outbox transaccional, tabla `outbox_events`).
 *
 * Contrato entre módulos de negocio (productores) e integraciones (consumidor):
 *  - Los módulos llaman `emitDomainEvent(tx, tenantId, type, payload)` DENTRO de la
 *    transacción del cambio (la de `c.var.db.run` o `withSystem`). Si se revierte, no hay evento.
 *  - El worker de integraciones (`src/jobs`) lee los pendientes como app_admin, ejecuta el
 *    manejador registrado para cada `type` (notificaciones WhatsApp/correo, etc.), marca
 *    `processed_at` y reintenta con backoff ante error.
 *  - Los payloads llevan solo identificadores y datos mínimos: el consumidor relee lo que
 *    necesite de la base (evita enviar datos desactualizados o sensibles en el evento).
 *
 * Para añadir un evento: agregar su tipo y payload aquí y su manejador en integraciones.
 */
export interface DomainEventMap {
  /** Cita creada (manual o por el bot). `requiresApproval` → notificar al propietario. */
  'appointment.created': {
    appointmentId: string
    requiresApproval: boolean
    source: 'bot' | 'manual'
  }
  'appointment.confirmed': { appointmentId: string; by: 'owner' | 'agent' }
  'appointment.cancelled': {
    appointmentId: string
    by: 'owner' | 'agent' | 'client' | 'system'
    reason?: string
    /** faltaban menos horas que `late_cancel_hours` → aviso interno de cancelación tardía. */
    late?: boolean
    /** el cliente respondió NO al recordatorio de 24 h (no cuenta como tardía). */
    declinedReminder?: boolean
  }
  /**
   * el cliente respondió NO al recordatorio y la inmobiliaria no cancela sola
   * (`decline_cancels` apagado): la cita sigue agendada y se avisa al asesor para que lo llame.
   */
  'appointment.client_declined': {
    appointmentId: string
    note: string | null
    /** eligió «Reprogramar» (la cita sigue agendada; el Empleado IA la reagenda). */
    reschedule?: boolean
  }
  /** el cliente respondió «sí, asisto» al recordatorio (aviso al equipo). */
  'appointment.client_confirmed': { appointmentId: string }
  'appointment.completed': { appointmentId: string }
  'appointment.no_show': { appointmentId: string }
  /** Cambió la fecha/hora (5.7). Si requiere aprobación, además se emite `appointment.created`. */
  'appointment.rescheduled': {
    appointmentId: string
    previousScheduledAt: string
    requiresApproval: boolean
    /**
     * quién la movió. `client` = desde el chat (la IA ya le confirmó en la conversación: no se
     * le envía otro aviso); `staff` (panel) u `owner` → aviso transaccional al cliente.
     */
    source?: 'client' | 'staff' | 'owner'
    /** estado antes de moverla (`confirmed` → el aviso dice si hay que volver a confirmar). */
    previousStatus?: string
  }
  /** Un asesor escaló la cita (5.7): se abre una escalación para el lead. */
  'appointment.escalated': { appointmentId: string; reason: string | null }
  /** Escalación nueva o deduplicada (nueva entrada en history). */
  'escalation.created': { escalationId: string; deduplicated: boolean }
  'escalation.assigned': { escalationId: string; assignedTo: string }
  'escalation.resolved': { escalationId: string; unpauseBot: boolean }
  'lead.bot_paused': { leadId: string; conversationId: string | null; reason: string }
  /**
   * `by: 'team'` = lo reactivó una persona (soltar, encender, reanudar, `#ia on`): el
   * Empleado IA atiende lo que el cliente dejó pendiente. Ausente = reactivación automática.
   */
  'lead.bot_unpaused': { leadId: string; conversationId: string | null; by?: 'team' }
  /**
   * Un usuario del dashboard responde manualmente al cliente. `reopen`: este mensaje es la
   * única reapertura fuera de 24 h (`template` = `retomar_conversacion`; `text` = texto por QR).
   */
  'message.outbound_requested': {
    conversationId: string
    messageId: string
    reopen?: 'template' | 'text'
  }
  /** Documento subido para RAG: procesar (texto → chunks → embeddings). */
  'document.uploaded': { documentId: string }
  /**
   * La propiedad dejó de estar `active`. `owner_unavailable`: el propietario respondió por
   * WhatsApp; `manual`: el staff la pasó a reservada/inactiva/vendida/arrendada desde el panel o la
   * API (solo al salir de `active`). El manejador avisa al asesor de cada cita futura abierta
   * (las citas NO se cancelan solas). `status`: estado nuevo (ausente en eventos antiguos).
   */
  'property.deactivated': {
    propertyId: string
    reason: 'owner_unavailable' | 'manual'
    status?: PropertyStatus
    /**
     * momento del cambio (ISO). Con `status = 'reserved'` el manejador avisa además al
     * propietario UNA vez por reserva (idempotencia: `notification_logs` desde este momento).
     */
    at?: string
  }
  /** El bot no encontró horarios de visita → plantilla `consulta_disponibilidad` al asesor. */
  'availability.inquiry_requested': { inquiryId: string }
  /** Lead nuevo (bot, panel o API). `overPlan` = creado por el bot sobre el límite. */
  'lead.created': { leadId: string; source: LeadSource; overPlan: boolean }
  /** Cambio de etapa del lead (panel, API o bot). */
  'lead.status_changed': { leadId: string; from: LeadStatus; to: LeadStatus }
  /** Evento interno: el uso de leads del mes cruzó un umbral → correo al administrador. */
  'billing.lead_quota_alert': {
    threshold: number
    count: number
    limit: number
    /** Primer día del mes (zona del tenant), AAAA-MM-DD. */
    period: string
  }
  /**
   * se suprimieron los datos de un titular (el lead ya no existe). `files` = claves
   * privadas del almacenamiento (audios, fotos, documentos del chat y adjuntos) que el manejador
   * borra con reintentos. Sin datos personales.
   */
  'lead.suppressed': { leadId: string; files: string[] }
  /**
   * (interno; no sale por webhooks): se borró o se unió un lead → borrar los archivos de su
   * foto de perfil. `leadIds` = carpetas `<tenant>/contact-avatars/<lead>/` (se borran si el lead
   * ya no existe y ninguna fila usa sus archivos); `keys` = archivos de las filas descartadas que
   * pueden vivir en otra carpeta (foto heredada en una unión). Sin datos personales.
   */
  'contact_avatar.purge': { leadIds: string[]; keys: string[] }
  /** Evento interno: webhook desactivado por fallos seguidos → correo al administrador. */
  'webhook.endpoint_disabled': { endpointId: string; failures: number }
  /**
   * (interno; no sale por webhooks): una propiedad o un propietario cambió y la inmobiliaria
   * tiene Wasi/Notion con sincronización automática → trabajo `external-sync` (con debounce).
   * Se emite SOLO con `requestExternalSync` (que comprueba la integración en la base).
   */
  'external_sync.requested': { entity: ExternalSyncEntity; entityId: string }
  /** Evento interno: importación masiva confirmada → trabajo `data-import`. */
  'import.requested': { importId: string }
  /**
   * (interno; no sale por webhooks): UN evento por lote importado (hasta 500 filas) con los
   * ids creados/actualizados, en vez de uno por fila. El manejador escalona la sincronización
   * externa y la revisión con IA. `offset` = posición del lote en el archivo.
   */
  /**
   * (interno; no sale por webhooks): se publicó una versión del asistente (publicar o volver
   * atrás). El pipeline ya la lee en el siguiente turno sin este evento; sirve para refrescar
   * otros paneles abiertos.
   */
  'assistant.published': { versionId: string; number: number; source: 'publish' | 'restore' }
  'import.batch_committed': {
    importId: string
    entity: 'properties' | 'owners'
    created: string[]
    updated: string[]
    offset: number
  }
}

export type DomainEventType = keyof DomainEventMap

export async function emitDomainEvent<T extends DomainEventType>(
  tx: Tx,
  tenantId: string,
  type: T,
  payload: DomainEventMap[T],
): Promise<void> {
  await tx.insert(outboxEvents).values({ tenantId, type, payload })
}

/**
 * pide sincronizar `entity` con Wasi/Notion DENTRO de la transacción del cambio. Solo
 * inserta el evento si la inmobiliaria tiene una integración con sincronización automática
 * (`external_sync_wanted`, migración 0211): sin integración no queda nada en el outbox.
 */
export async function requestExternalSync(
  tx: Tx,
  tenantId: string,
  entity: ExternalSyncEntity,
  entityId: string,
): Promise<void> {
  const payload: DomainEventMap['external_sync.requested'] = { entity, entityId }
  await tx.execute(sql`
    insert into public.outbox_events (tenant_id, type, payload)
    select ${tenantId}::uuid, 'external_sync.requested', ${JSON.stringify(payload)}::jsonb
    where public.external_sync_wanted(${tenantId}::uuid)`)
}

/**
 * lo mismo para TODAS las propiedades de la inmobiliaria que cumplan `where`: las que usan
 * una foto recién aprobada o las de un propietario que se va a borrar (llamar ANTES del
 * borrado: después ya no tienen `owner_id`).
 */
export async function requestExternalSyncWhere(
  tx: Tx,
  tenantId: string,
  where: { imageUrl: string } | { ownerId: string },
): Promise<void> {
  const cond =
    'imageUrl' in where
      ? sql`${where.imageUrl} = any(p.images)`
      : sql`p.owner_id = ${where.ownerId}::uuid`
  await tx.execute(sql`
    insert into public.outbox_events (tenant_id, type, payload)
    select p.tenant_id, 'external_sync.requested',
           jsonb_build_object('entity', 'property', 'entityId', p.id)
      from public.properties p
     where p.tenant_id = ${tenantId}::uuid and ${cond}
       and public.external_sync_wanted(${tenantId}::uuid)`)
}

import {
  CONSENT_CHANNELS,
  CONSENT_PURPOSES,
  CONSENT_SUBJECT_TYPES,
  LEGAL_DOCUMENT_KEYS,
} from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { check, index, inet, pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, inList } from './common'
import { tenants } from './tenants'

/**
 * Evidencia de autorizaciones de tratamiento de datos (; Ley 1581 art. 9, Decreto 1377 de 2013
 * art. 7–8). Una fila por autorización otorgada: texto (versión + SHA-256), documento al que
 * remite y su versión, fecha, IP, navegador, canal y referencia del titular (sin copiar sus
 * datos). Solo inserción (migración 0191: nadie la actualiza ni la borra; desde 0201 la única
 * actualización admitida es ANONIMIZAR la IP y el navegador al suprimir los datos del titular).
 *
 * `tenant_id` NULL = autorización ante la PLATAFORMA (p. ej. "Publica con nosotros"): solo la ve
 * `app_admin`. Con tenant: RLS por inmobiliaria (la responsable de sus titulares).
 * `subject_id` sin FK a propósito: la evidencia sobrevive a la supresión del titular (prueba de
 * la autorización, art. 17 lit. b Ley 1581) sin conservar sus datos de contacto.
 */
export const consentRecords = pgTable(
  'consent_records',
  {
    id: id(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').notNull(),
    subjectId: uuid('subject_id'),
    purpose: text('purpose').notNull(),
    channel: text('channel').notNull(),
    consentVersion: text('consent_version').notNull(),
    textSha256: text('text_sha256').notNull(),
    document: text('document').notNull(),
    documentVersion: text('document_version').notNull(),
    /** Inmueble del formulario del portal (referencia, sin FK: puede borrarse después). */
    propertyId: uuid('property_id'),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    /**
     * usuario del panel que DECLARÓ la autorización (`manual_entry`) o registró la
     * revocatoria/supresión; API key con la que se registró (sin FK: la prueba sobrevive).
     */
    declaredBy: uuid('declared_by'),
    apiKeyId: uuid('api_key_id'),
    createdAt: createdAt(),
  },
  (t) => [
    check('consent_records_subject_type_check', inList('subject_type', CONSENT_SUBJECT_TYPES)),
    check('consent_records_purpose_check', inList('purpose', CONSENT_PURPOSES)),
    check('consent_records_channel_check', inList('channel', CONSENT_CHANNELS)),
    check('consent_records_document_check', inList('document', LEGAL_DOCUMENT_KEYS)),
    check('consent_records_sha256_check', sql`text_sha256 ~ '^[0-9a-f]{64}$'`),
    index('idx_consent_records_subject').on(t.tenantId, t.subjectType, t.subjectId),
    // con `id` (desempate del listado), en el orden del listado.
    index('idx_consent_records_tenant_created').on(
      t.tenantId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
  ],
)

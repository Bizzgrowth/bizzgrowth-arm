import {
  CONSENT_TEXTS,
  type ConsentChannel,
  type ConsentPurpose,
  type ConsentSubjectType,
  LEGAL_DOCUMENTS,
  type UserRole,
} from '@inmobiliaria/contracts'
import { consentTextSha256 } from '../../modules/consents/record'
import { consentRecords } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * Evidencia de autorizaciones, mínima: el "Me interesa" del primer lead en el portal, el
 * aviso del asistente al segundo por WhatsApp y la aceptación de la cuenta de los 3 usuarios
 * (sin ella el panel los detiene en «Aceptar términos»; la del admin conserva su id).
 * IP de ejemplo del rango de documentación (RFC 5737), nunca una real.
 */
export async function seedConsents(
  ctx: SeedCtx,
  refs: { userIds: Record<UserRole, string>; leadIds: string[]; propertyIds: string[] },
) {
  const { tx, id, tenantId, base } = ctx
  const rows: {
    key: string
    subjectType: ConsentSubjectType
    subjectId: string | undefined
    purpose: ConsentPurpose
    channel: ConsentChannel
    propertyId?: string
    ip?: string
    days: number
  }[] = [
    {
      key: 'consent:portal',
      subjectType: 'lead',
      subjectId: refs.leadIds[0],
      purpose: 'portal_interest',
      channel: 'web',
      propertyId: refs.propertyIds[0],
      ip: '203.0.113.10',
      days: -1,
    },
    {
      key: 'consent:whatsapp',
      subjectType: 'lead',
      subjectId: refs.leadIds[1],
      purpose: 'messaging_notice',
      channel: 'whatsapp',
      days: -2,
    },
    ...(['admin', 'agent', 'read_only'] as const).map((role, i) => ({
      key: role === 'admin' ? 'consent:admin' : `consent:${role}`,
      subjectType: 'user' as const,
      subjectId: refs.userIds[role],
      purpose: 'panel_account' as const,
      channel: 'web' as const,
      ip: `203.0.113.${20 + i}`,
      days: -30 + i,
    })),
  ]
  for (const r of rows) {
    if (!r.subjectId) continue
    const text = CONSENT_TEXTS[r.purpose]
    await tx
      .insert(consentRecords)
      .values({
        id: id(r.key),
        tenantId,
        subjectType: r.subjectType,
        subjectId: r.subjectId,
        purpose: r.purpose,
        channel: r.channel,
        consentVersion: text.version,
        textSha256: consentTextSha256(r.purpose),
        document: text.document,
        documentVersion: LEGAL_DOCUMENTS[text.document].version,
        propertyId: r.propertyId ?? null,
        ip: r.ip ?? null,
        userAgent: r.ip ? 'Mozilla/5.0 (ejemplo de la siembra)' : null,
        createdAt: at(base, r.days),
      })
      .onConflictDoNothing()
  }
}

import { and, eq, gte } from 'drizzle-orm'
import { notificationLogs, owners, properties } from '../../db/schema'
import type { JobDeps } from '../../jobs/automations'
import { notify } from '../messaging/notifier'
import { botCtx, tenantInfo } from '../messaging/store'

/*
 * Aviso al propietario cuando su propiedad pasa a «Reservada» (manejador de
 * `property.deactivated` con `status = 'reserved'`, junto al aviso de citas de propiedades no disponibles).
 *
 * Reutiliza el mecanismo de avisos que ya existe (`notify`): WhatsApp por el canal del tenant
 * (texto: en Evolution sale tal cual; en Meta/Twilio fuera de la ventana de 24 h falla, porque
 * NO hay plantilla aprobada para esto) y, si no sale, correo si el propietario lo tiene. Sin
 * canal ni correo, o si el propietario solo acepta llamadas, no sale nada automático: la ficha del
 * panel le recuerda al equipo avisarle (aviso interno). No incluye datos del cliente que reservó.
 *
 * Se relee todo al procesar (si ya no está reservada, no se avisa) y es idempotente por reserva:
 * un envío `sent` desde el momento del cambio (`at`) no se repite si el evento se reintenta.
 */

export type ReservedNoticeResult = 'sent' | 'skipped' | 'not_delivered'

/** Texto del aviso (WhatsApp y correo). Exportado para los tests. */
export function reservedNoticeText(args: {
  ownerName: string
  title: string
  propertyCode: string | null
  tenantName: string
}): string {
  return [
    `Hola, ${args.ownerName}. 🏠 Le contamos que su propiedad *${args.title}* (${args.propertyCode ?? 's/c'}) quedó *reservada*.`,
    '',
    `Mientras siga reservada no se agendan visitas nuevas. ${args.tenantName} le avisará cualquier novedad.`,
  ].join('\n')
}

export async function noticeOwnerReserved(
  deps: JobDeps,
  tenantId: string,
  p: { propertyId: string; at?: string },
): Promise<ReservedNoticeResult> {
  const since = p.at ? new Date(p.at) : null
  const ctx = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const [row] = await tx
      .select({
        id: properties.id,
        status: properties.status,
        title: properties.title,
        propertyCode: properties.propertyCode,
        owner: {
          name: owners.name,
          phone: owners.phone,
          email: owners.email,
          preference: owners.contactPreference,
        },
      })
      .from(properties)
      .leftJoin(owners, eq(owners.id, properties.ownerId))
      .where(eq(properties.id, p.propertyId))
    if (row?.status !== 'reserved' || !row.owner) return null
    const info = await tenantInfo(tx, tenantId)
    return { ...row, owner: row.owner, tenantName: info?.name ?? 'La inmobiliaria' }
  })
  if (!ctx) return 'skipped'

  if (since && !Number.isNaN(since.getTime())) {
    const sent = await deps.data.withSystem((tx) =>
      tx
        .select({ id: notificationLogs.id })
        .from(notificationLogs)
        .where(
          and(
            eq(notificationLogs.tenantId, tenantId),
            eq(notificationLogs.relatedType, 'property'),
            eq(notificationLogs.relatedId, ctx.id),
            eq(notificationLogs.status, 'sent'),
            gte(notificationLogs.createdAt, since),
          ),
        )
        .limit(1),
    )
    if (sent.length > 0) return 'skipped'
  }

  const prefs = ctx.owner.preference
  const byWhatsapp = prefs.includes('whatsapp')
  // «Solo llamada»: nada automático (la ficha del panel pide avisarle por teléfono).
  if (!byWhatsapp && !prefs.includes('email')) return 'not_delivered'
  const res = await notify(deps, {
    tenantId,
    recipient: {
      phone: byWhatsapp ? ctx.owner.phone : null,
      name: ctx.owner.name,
      email: ctx.owner.email,
      type: 'client',
    },
    text: reservedNoticeText({
      ownerName: ctx.owner.name,
      title: ctx.title,
      propertyCode: ctx.propertyCode,
      tenantName: ctx.tenantName,
    }),
    related: { type: 'property', id: ctx.id },
    emailSubject: `Su propiedad ${ctx.title} quedó reservada`,
  })
  return res.whatsapp || res.email ? 'sent' : 'not_delivered'
}

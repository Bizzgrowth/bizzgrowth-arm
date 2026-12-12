import {
  contactAvatars,
  contactBlocks,
  conversationLabels,
  inboxLabels,
  inboxSettings,
  messageRevisions,
  messageStars,
  quickReplies,
} from '../schema'
import type { SeedCtx } from './context'

/**
 * herramientas de la bandeja de ejemplo para los dos tenants (el panel las muestra y las
 * pruebas de RLS tienen filas de ambos): dos etiquetas (una puesta en la primera conversación),
 * dos respuestas rápidas, los límites del anti-spam y un contacto bloqueado (el lead "perdido",
 * sin conversación). Idempotente (ids deterministas / claves únicas).
 */
export async function seedInbox(ctx: SeedCtx, refs: { adminId: string; leadIds: string[] }) {
  const { tx, t, id, tenantId } = ctx
  const labels = [
    { key: 'label:seguimiento', name: 'Seguimiento', color: 'blue' },
    { key: 'label:vip', name: 'Cliente VIP', color: 'amber' },
  ]
  for (const l of labels) {
    await tx
      .insert(inboxLabels)
      .values({ id: id(l.key), tenantId, name: l.name, color: l.color })
      .onConflictDoNothing()
  }
  await tx
    .insert(conversationLabels)
    .values({ conversationId: id('conversation:0'), labelId: id('label:vip'), tenantId })
    .onConflictDoNothing()
  const replies = [
    {
      key: 'quick:saludo',
      shortcut: 'saludo',
      title: 'Saludo',
      body: 'Hola {cliente}, soy {asesor} de {inmobiliaria}. ¿En qué te puedo ayudar?',
    },
    {
      key: 'quick:visita',
      shortcut: 'visita',
      title: 'Agendar visita',
      body: '¿Qué día y hora te queda bien para conocer el inmueble, {cliente}?',
    },
  ]
  for (const q of replies) {
    await tx
      .insert(quickReplies)
      .values({
        id: id(q.key),
        tenantId,
        shortcut: q.shortcut,
        title: q.title,
        body: q.body,
        createdBy: refs.adminId,
      })
      .onConflictDoNothing()
  }
  await tx
    .insert(inboxSettings)
    .values({ tenantId, proactiveMaxPer24h: 2, newChatsPerDay: 20, unansweredMax: 2 })
    .onConflictDoNothing()
  const lost = refs.leadIds.at(-1)
  if (lost) {
    await tx
      .insert(contactBlocks)
      .values({
        id: id('block:lost'),
        tenantId,
        channel: 'whatsapp',
        contactId: `${t.phonePrefix}20000${9 + refs.leadIds.length}`,
        leadId: lost,
        providerSynced: false,
        reason: 'Pidió no volver a ser contactado por WhatsApp',
        blockedBy: refs.adminId,
      })
      .onConflictDoNothing()
  }
  // foto de perfil ya consultada (sin foto: iniciales). Las fotos reales las trae la vía QR.
  const first = refs.leadIds[0]
  if (first) {
    await tx
      .insert(contactAvatars)
      .values({
        id: id('avatar:0'),
        tenantId,
        leadId: first,
        status: 'none',
        checkedAt: new Date(),
      })
      .onConflictDoNothing()
  }
  // un mensaje destacado por el admin y una edición del cliente con su versión anterior
  // (el panel los muestra y las pruebas de RLS tienen filas de ambos tenants).
  await tx
    .insert(messageStars)
    .values({
      tenantId,
      userId: refs.adminId,
      messageId: id('conversation:0:msg:1'),
      conversationId: id('conversation:0'),
    })
    .onConflictDoNothing()
  await tx
    .insert(messageRevisions)
    .values({
      id: id('revision:0'),
      tenantId,
      messageId: id('conversation:0:msg:0'),
      action: 'edit',
      actor: 'customer',
      content: 'Hola, busco un inmueble',
    })
    .onConflictDoNothing()
}

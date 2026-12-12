import { createHash } from 'node:crypto'
import { conversations, messages, whatsappGroups } from '../schema'
import { at, type SeedCtx } from './context'

/**
 * un GRUPO de WhatsApp de ejemplo en la Bandeja para los dos tenants (las pruebas de RLS
 * exigen filas de ambos en cada tabla de tenant): el grupo del copiloto de ejemplo (mismo id que
 * `copilot.ts`) por la vía Evolution, con un mensaje de un participante, el pedido de la persona
 * del copiloto y la respuesta de la línea (los dos últimos con los ids de `copilot_messages`: la
 * marca del copiloto se ve en la Bandeja). Sin lead (un grupo no es un cliente). Nombres y
 * números ficticios. Idempotente (ids deterministas).
 */
export async function seedGroups(ctx: SeedCtx) {
  const { tx, t, id, tenantId, base } = ctx
  const jid = `1203630000${String(Number.parseInt(id('copilot:group').slice(0, 8), 16) % 1e8).padStart(8, '0')}@g.us`
  const groupId = id('group:0')
  const convId = id('group:conversation:0')
  await tx
    .insert(whatsappGroups)
    .values({
      id: groupId,
      tenantId,
      channelId: id('whatsapp:evolution'),
      jid,
      name: 'Equipo comercial (ejemplo)',
      nameFetchedAt: at(base, -1),
    })
    .onConflictDoNothing()
  await tx
    .insert(conversations)
    .values({ id: convId, tenantId, groupId, status: 'active', startedAt: at(base, -1, -1) })
    .onConflictDoNothing()
  const key = (v: string) => `p${createHash('sha256').update(v).digest('hex').slice(0, 20)}`
  const member = `${t.phonePrefix}7770001`
  const guest = `${t.phonePrefix}7770002`
  const author = (phone: string, pushName: string) => ({
    key: key(`tel:${phone.replace(/\D/g, '')}`),
    phone,
    lid: null,
    pushName,
    memberId: phone === member ? id('copilot:member') : null,
    userId: null,
    line: false,
  })
  const rows = [
    {
      key: 'group:message:0',
      role: 'user',
      content: 'Buenos días, ¿quién muestra hoy el apartamento del centro?',
      author: author(guest, 'Asesor externo'),
      wa: `seed-grupo-${t.slug}`,
      at: at(base, -1, -0.5),
    },
    {
      key: 'group:message:1',
      role: 'user',
      content: '¿Qué apartamentos tenemos activos en la zona norte?',
      author: author(member, 'Coordinación'),
      wa: `seed-in-${t.slug}`,
      at: at(base, -1),
    },
    {
      key: 'group:message:2',
      role: 'assistant',
      content: `Tenemos varios activos en ${t.city}; te paso la lista por zona si quieres.`,
      author: {
        key: 'linea',
        phone: null,
        lid: null,
        pushName: null,
        memberId: null,
        userId: null,
        line: true,
      },
      wa: `seed-out-${t.slug}`,
      at: at(base, -1, 0.01),
    },
  ] as const
  for (const r of rows) {
    await tx
      .insert(messages)
      .values({
        id: id(r.key),
        tenantId,
        conversationId: convId,
        role: r.role,
        content: r.content,
        kind: 'text',
        whatsappMessageId: r.wa,
        channelId: id('whatsapp:evolution'),
        deliveryStatus: r.role === 'assistant' ? 'read' : null,
        author: r.author,
        createdAt: r.at,
      })
      .onConflictDoNothing()
  }
}

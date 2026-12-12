import {
  CHANNEL_TYPE_LABELS,
  type ChannelUpdateInput,
  channelTypeOf,
  type Deleted,
  type MessagingChannelCreateInput,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { tenants, whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { audit } from '../../../lib/audit'
import type { Scope } from '../../../lib/scope'
import { retireNumber } from '../numbers/lifecycle'
import { assertNumberSlot, routesOf } from '../numbers/shared'
import {
  type ChannelDeps,
  type ChannelTypes,
  getRow,
  patchRow,
  rowChannelType,
  toChannel,
  toRuntime,
} from './shared'

// ---------------------------------------------------------------------------
// CRUD (admin). En WhatsApp cada canal es la VÍA de un número (bandeja): crear un canal
// crea su bandeja provisional (cuenta para el límite), el predeterminado es del número y borrar
// el canal borra la vía (y la bandeja si queda vacía: sin historial se borra, con historial se
// archiva). La API nueva de bandejas es `/v1/whatsapp/numbers` (numbers/**).
// ---------------------------------------------------------------------------

/** Números predeterminados del tenant y números archivados (sus vías no se listan aquí). */
async function numberFlags(tx: Tx) {
  const rows = await tx
    .select({
      id: whatsappNumbers.id,
      isDefault: whatsappNumbers.isDefault,
      activeChannelId: whatsappNumbers.activeChannelId,
      archivedAt: whatsappNumbers.archivedAt,
    })
    .from(whatsappNumbers)
  return new Map(rows.map((r) => [r.id, r]))
}

export async function listChannels(deps: ChannelDeps, scope: Scope, types?: ChannelTypes) {
  const { rows, flags } = await scope.db.read(async (tx) => ({
    rows: await tx
      .select()
      .from(whatsappChannels)
      .where(types ? inArray(whatsappChannels.channelType, [...types]) : undefined)
      .orderBy(desc(whatsappChannels.isDefault), asc(whatsappChannels.createdAt)),
    flags: await numberFlags(tx),
  }))
  const items = rows
    .filter((r) => !r.numberId || !flags.get(r.numberId)?.archivedAt)
    .map((r) => {
      const n = r.numberId ? flags.get(r.numberId) : undefined
      // Un solo predeterminado: la vía activa del número predeterminado (o su primera vía).
      const first = rows.find((x) => x.numberId === r.numberId)
      const shown = n?.activeChannelId ? n.activeChannelId === r.id : first?.id === r.id
      return toChannel(deps.env, r, Boolean(n?.isDefault && shown))
    })
  return { items }
}

export async function createChannel(
  deps: ChannelDeps,
  scope: Scope,
  input: MessagingChannelCreateInput,
) {
  const tenantId = scope.auth.tenant.id
  const channelType = channelTypeOf(input.provider)
  const row = await scope.db.run(async (tx) => {
    const name = input.name ?? `${CHANNEL_TYPE_LABELS[channelType]} principal`
    let numberId: string | null = null
    let isDefault = false
    if (channelType === 'whatsapp') {
      // Bandeja provisional (sin número hasta que la vía lo informe al conectar).
      await assertNumberSlot(tx, tenantId)
      const [anyDefault] = await tx
        .select({ id: whatsappNumbers.id })
        .from(whatsappNumbers)
        .where(and(eq(whatsappNumbers.isDefault, true), isNull(whatsappNumbers.archivedAt)))
      isDefault = input.isDefault || !anyDefault
      if (isDefault) await tx.update(whatsappNumbers).set({ isDefault: false })
      const [n] = await tx
        .insert(whatsappNumbers)
        .values({ tenantId, name, isDefault })
        .returning({ id: whatsappNumbers.id })
      numberId = n?.id ?? null
    } else {
      const existing = await tx
        .select({ id: whatsappChannels.id })
        .from(whatsappChannels)
        .where(eq(whatsappChannels.channelType, channelType))
      isDefault = input.isDefault || existing.length === 0
      if (isDefault) {
        await tx
          .update(whatsappChannels)
          .set({ isDefault: false })
          .where(
            and(
              eq(whatsappChannels.isDefault, true),
              eq(whatsappChannels.channelType, channelType),
            ),
          )
      }
    }
    const [created] = await tx
      .insert(whatsappChannels)
      .values({
        tenantId,
        channelType,
        provider: input.provider,
        name,
        isDefault: channelType === 'whatsapp' ? false : isDefault,
        numberId,
        status: 'disconnected',
      })
      .returning()
    if (!created) throw new Error('No se pudo crear el canal')
    if (numberId) {
      await tx
        .update(whatsappNumbers)
        .set({ activeChannelId: created.id })
        .where(eq(whatsappNumbers.id, numberId))
    }
    let out = created
    if (input.provider === 'evolution') {
      const [t] = await tx
        .select({ slug: tenants.slug })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
      out = await patchRow(tx, created.id, {
        externalId: `inmo-${(t?.slug ?? 'tenant').slice(0, 40)}-${created.id.slice(0, 8)}`,
      })
    }
    await audit(tx, scope, {
      action: 'whatsapp_channel.created',
      entity: 'whatsapp_channel',
      entityId: out.id,
      diff: { provider: input.provider, channelType, name: out.name, isDefault, numberId },
    })
    return { out, isDefault }
  })
  return toChannel(deps.env, row.out, row.isDefault)
}

export async function updateChannel(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  input: ChannelUpdateInput,
  types?: ChannelTypes,
) {
  const row = await scope.db.run(async (tx) => {
    const current = await getRow(tx, id, types)
    const whatsapp = rowChannelType(current) === 'whatsapp'
    if (input.isDefault && whatsapp && current.numberId) {
      // WhatsApp: el predeterminado es del número; esta vía pasa a ser la que se muestra.
      await tx
        .update(whatsappNumbers)
        .set({ isDefault: false })
        .where(and(eq(whatsappNumbers.isDefault, true), ne(whatsappNumbers.id, current.numberId)))
      await tx
        .update(whatsappNumbers)
        .set({ isDefault: true })
        .where(eq(whatsappNumbers.id, current.numberId))
    } else if (input.isDefault) {
      await tx
        .update(whatsappChannels)
        .set({ isDefault: false })
        .where(
          and(
            eq(whatsappChannels.isDefault, true),
            eq(whatsappChannels.channelType, rowChannelType(current)),
            ne(whatsappChannels.id, id),
          ),
        )
    }
    const updated = await patchRow(tx, id, {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.isDefault && !whatsapp ? { isDefault: true } : {}),
    })
    await audit(tx, scope, {
      action: 'whatsapp_channel.updated',
      entity: 'whatsapp_channel',
      entityId: id,
      diff: input,
    })
    let numberDefault = false
    if (whatsapp && updated.numberId) {
      const [n] = await tx
        .select({ isDefault: whatsappNumbers.isDefault })
        .from(whatsappNumbers)
        .where(eq(whatsappNumbers.id, updated.numberId))
      numberDefault = Boolean(n?.isDefault)
    }
    return { updated, numberDefault }
  })
  return toChannel(deps.env, row.updated, row.numberDefault)
}

export async function deleteChannel(
  deps: ChannelDeps,
  scope: Scope,
  id: string,
  types?: ChannelTypes,
): Promise<Deleted> {
  const row = await scope.db.read((tx) => getRow(tx, id, types))
  // Desconecta y elimina lo externo (instancia Evolution, suscripción de la app en Meta); un
  // fallo externo no bloquea el borrado.
  try {
    const provider = deps.integrations.providers(toRuntime(deps, row))
    await provider.disconnect()
    await provider.remove()
  } catch (err) {
    scope.log.warn({ err, channelId: id }, 'no se pudo limpiar el canal en el proveedor')
  }
  await scope.db.run(async (tx) => {
    if (row.numberId) {
      await tx
        .update(whatsappNumbers)
        .set({ activeChannelId: null })
        .where(and(eq(whatsappNumbers.id, row.numberId), eq(whatsappNumbers.activeChannelId, id)))
    }
    await tx.delete(whatsappChannels).where(eq(whatsappChannels.id, id))
    if (row.numberId) {
      // La bandeja que queda sin vías: sin historial se borra; con historial se archiva.
      const [n] = await tx
        .select()
        .from(whatsappNumbers)
        .where(eq(whatsappNumbers.id, row.numberId))
        .for('update')
      if (n && (await routesOf(tx, [n.id])).length === 0) await retireNumber(tx, scope, n, [row])
    } else if (row.isDefault) {
      const [next] = await tx
        .select()
        .from(whatsappChannels)
        .where(eq(whatsappChannels.channelType, rowChannelType(row)))
        .orderBy(asc(whatsappChannels.createdAt))
        .limit(1)
      if (next) await patchRow(tx, next.id, { isDefault: true })
    }
    await audit(tx, scope, {
      action: 'whatsapp_channel.deleted',
      entity: 'whatsapp_channel',
      entityId: id,
    })
  })
  return { id, deleted: true }
}

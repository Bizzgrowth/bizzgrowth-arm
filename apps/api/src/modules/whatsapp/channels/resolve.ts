import type {
  ChannelType,
  MessagingProvider as MessagingProviderKind,
} from '@inmobiliaria/contracts'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import type { AppDeps } from '../../../context'
import { whatsappChannels, whatsappNumbers } from '../../../db/schema'
import type { ChannelRuntime, MessagingProvider } from '../../../integrations/whatsapp'
import { type ChannelDeps, type ChannelRow, rowChannelType, toRuntime } from './shared'

// ---------------------------------------------------------------------------
// Uso interno (pipeline, notificaciones, jobs)
// ---------------------------------------------------------------------------

export interface ResolvedChannel {
  row: ChannelRow
  runtime: ChannelRuntime
  provider: MessagingProvider
}

interface NumberPick {
  id: string
  isDefault: boolean
  activeChannelId: string | null
}

/**
 * Orden de las vías de WhatsApp conectadas (CANALES-Y-BANDEJA.md §5.3): la vía ACTIVA del
 * número de la vía indicada (se resuelve AL ENVIAR: un cambio de vía aplica a lo ya programado),
 * luego las demás de ese número, luego la activa del número predeterminado y las del resto.
 * Las vías de números archivados no envían.
 */
function whatsappOrder(rows: ChannelRow[], numbers: NumberPick[], wanted?: ChannelRow) {
  const live = new Set(numbers.map((n) => n.id))
  const usable = rows.filter((r) => r.numberId && live.has(r.numberId))
  const out: ChannelRow[] = []
  const push = (r?: ChannelRow) => {
    if (r && !out.includes(r)) out.push(r)
  }
  const pushNumber = (n?: NumberPick) => {
    if (!n) return
    push(usable.find((r) => r.id === n.activeChannelId))
    for (const r of usable.filter((x) => x.numberId === n.id)) push(r)
  }
  if (wanted?.numberId) pushNumber(numbers.find((n) => n.id === wanted.numberId))
  for (const n of numbers) pushNumber(n)
  return out
}

/**
 * Canal de envío de un tenant.
 *  - WhatsApp: la vía activa del número de la vía indicada, o la del número predeterminado, o
 *    cualquiera conectada (ver `whatsappOrder`). `null` = WhatsApp "no configurado" (correo).
 *  - Instagram/Messenger: SOLO el indicado (los IGSID/PSID son de esa cuenta/página; otra
 *    cuenta no puede escribirle a ese cliente). Nunca se cae a otro tipo de canal.
 * Sin `channelId` ni `channelType` se busca un canal de WhatsApp (notificaciones al equipo).
 */
export async function resolveChannel(
  deps: ChannelDeps,
  tenantId: string,
  opts: { channelId?: string | null; channelType?: ChannelType; requireGroups?: boolean } = {},
): Promise<ResolvedChannel | null> {
  const { all, numbers } = await deps.data.withSystem(async (tx) => ({
    all: await tx
      .select()
      .from(whatsappChannels)
      .where(eq(whatsappChannels.tenantId, tenantId))
      .orderBy(desc(whatsappChannels.isDefault), asc(whatsappChannels.createdAt)),
    numbers: await tx
      .select({
        id: whatsappNumbers.id,
        isDefault: whatsappNumbers.isDefault,
        activeChannelId: whatsappNumbers.activeChannelId,
      })
      .from(whatsappNumbers)
      .where(and(eq(whatsappNumbers.tenantId, tenantId), isNull(whatsappNumbers.archivedAt)))
      .orderBy(desc(whatsappNumbers.isDefault), asc(whatsappNumbers.createdAt)),
  }))
  const wanted = opts.channelId ? all.find((r) => r.id === opts.channelId) : undefined
  const type: ChannelType =
    opts.channelType ?? (wanted ? rowChannelType(wanted) : undefined) ?? 'whatsapp'
  const rows = all.filter((r) => r.status === 'connected' && rowChannelType(r) === type)
  const ordered =
    type !== 'whatsapp'
      ? rows.filter((r) => r.id === opts.channelId)
      : whatsappOrder(rows, numbers, wanted)
  for (const row of ordered) {
    try {
      const runtime = toRuntime(deps, row)
      const provider = deps.integrations.providers(runtime)
      if (opts.requireGroups && !provider.capabilities.groups) continue
      return { row, runtime, provider }
    } catch (err) {
      deps.logger.warn({ err, channelId: row.id }, 'canal conectado sin proveedor utilizable')
    }
  }
  return null
}

/** Canal para un webhook entrante (sistema, antes de conocer el tenant). */
export async function channelForWebhook(
  deps: Pick<AppDeps, 'data'>,
  provider: MessagingProviderKind,
  channelId: string,
): Promise<ChannelRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(channelId)) return null
  const [row] = await deps.data.withSystem((tx) =>
    tx.select().from(whatsappChannels).where(eq(whatsappChannels.id, channelId)),
  )
  return row && row.provider === provider ? row : null
}

/** Canal por la cuenta que recibió el evento (webhook compartido de la app de la plataforma). */
export async function channelForAccount(
  deps: Pick<AppDeps, 'data'>,
  provider: 'instagram' | 'messenger',
  externalId: string,
): Promise<ChannelRow | null> {
  if (!/^\d{5,30}$/.test(externalId)) return null
  const [row] = await deps.data.withSystem((tx) =>
    tx
      .select()
      .from(whatsappChannels)
      .where(
        and(eq(whatsappChannels.provider, provider), eq(whatsappChannels.externalId, externalId)),
      ),
  )
  return row ?? null
}

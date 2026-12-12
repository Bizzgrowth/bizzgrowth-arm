import type { META_TEMPLATE_STATUSES, MetaTemplatesState } from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { whatsappChannels } from '../../../db/schema'
import {
  createMetaGraph,
  META_TEMPLATE_SPECS,
  metaTemplatePayload,
} from '../../../integrations/whatsapp'
import { audit } from '../../../lib/audit'
import { errors } from '../../../lib/errors'
import type { Scope } from '../../../lib/scope'
import {
  type ChannelDeps,
  type ChannelRow,
  decryptCredentials,
  providerHttpError,
} from '../channels/shared'
import { getRouteOf } from './shared'

/*
 * Plantillas de Meta con estado visible (CANALES-Y-BANDEJA.md §4.3): por cada plantilla que usa
 * la plataforma, su estado en la WABA (Aprobada / En revisión / Rechazada con motivo / Pausada /
 * Falta). Se guarda en `whatsapp_channels.templates_state` (no secreto); se refresca con
 * "Actualizar" (sync) y con el webhook `message_template_status_update`.
 */

type Status = (typeof META_TEMPLATE_STATUSES)[number]
const STATUS_OF: Record<string, Status> = {
  APPROVED: 'approved',
  PENDING: 'pending',
  IN_APPEAL: 'pending',
  REJECTED: 'rejected',
  PAUSED: 'paused',
  DISABLED: 'disabled',
}

interface StoredState {
  checkedAt: string | null
  remote: Record<string, { status: Status; reason: string | null }>
}

const storedOf = (row: ChannelRow): StoredState => {
  const raw = (row.templatesState ?? {}) as Partial<StoredState>
  return { checkedAt: raw.checkedAt ?? null, remote: raw.remote ?? {} }
}

function languageOf(deps: ChannelDeps, row: ChannelRow) {
  const creds = decryptCredentials(deps, row)
  return typeof creds?.templateLanguage === 'string'
    ? creds.templateLanguage
    : deps.env.META_TEMPLATE_LANGUAGE
}

function toState(deps: ChannelDeps, row: ChannelRow): MetaTemplatesState {
  const stored = storedOf(row)
  const language = languageOf(deps, row)
  return {
    routeId: row.id,
    language,
    checkedAt: stored.checkedAt,
    templates: META_TEMPLATE_SPECS.map((s) => ({
      name: s.name,
      category: s.category,
      language,
      status: stored.remote[s.name]?.status ?? 'missing',
      reason: stored.remote[s.name]?.reason ?? null,
    })),
  }
}

async function metaRoute(scope: Scope, numberId: string, routeId: string) {
  const row = await scope.db.read((tx) => getRouteOf(tx, numberId, routeId))
  if (row.provider !== 'meta')
    throw errors.badRequest('Las plantillas aprobadas solo existen en Meta')
  return row
}

export async function routeTemplates(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  routeId: string,
) {
  return toState(deps, await metaRoute(scope, numberId, routeId))
}

/** "Crear las que faltan" + "Actualizar": crea en la WABA las ausentes y guarda el estado. */
export async function syncRouteTemplates(
  deps: ChannelDeps,
  scope: Scope,
  numberId: string,
  routeId: string,
): Promise<MetaTemplatesState> {
  const row = await metaRoute(scope, numberId, routeId)
  const creds = decryptCredentials(deps, row)
  const token = typeof creds?.accessToken === 'string' ? creds.accessToken : null
  const wabaId = typeof creds?.wabaId === 'string' ? creds.wabaId : null
  if (!token || !wabaId)
    throw errors.invalidState('Conecta la vía de Meta antes de crear plantillas')
  const language = languageOf(deps, row)
  const graph = createMetaGraph({
    graphVersion: deps.env.META_GRAPH_VERSION,
    fetch: deps.integrations.fetch,
  })
  const remote: StoredState['remote'] = {}
  let created = 0
  try {
    const list = await graph.templates(token, wabaId)
    for (const t of list.filter((x) => x.language === language)) {
      remote[t.name] = { status: STATUS_OF[t.status] ?? 'pending', reason: t.reason }
    }
    for (const spec of META_TEMPLATE_SPECS) {
      if (remote[spec.name]) continue
      await graph.createTemplate(token, wabaId, metaTemplatePayload(spec, language))
      remote[spec.name] = { status: 'pending', reason: null }
      created++
    }
  } catch (err) {
    throw providerHttpError(err, 'WhatsApp (Meta)')
  }
  const state: StoredState = { checkedAt: new Date().toISOString(), remote }
  const updated = await scope.db.run(async (tx) => {
    const [r] = await tx
      .update(whatsappChannels)
      .set({ templatesState: state, updatedAt: new Date() })
      .where(eq(whatsappChannels.id, routeId))
      .returning()
    await audit(tx, scope, {
      action: 'whatsapp_route.templates_synced',
      entity: 'whatsapp_channel',
      entityId: routeId,
      diff: { created },
    })
    return r
  })
  if (!updated) throw errors.notFound('Vía')
  return toState(deps, updated)
}

/** Webhook `message_template_status_update` (sistema): actualiza el estado de una plantilla. */
export async function applyTemplateStatus(
  deps: Pick<ChannelDeps, 'data'>,
  routeId: string,
  update: { name: string; event: string; reason: string | null },
) {
  await deps.data.withSystem(async (tx) => {
    const [row] = await tx.select().from(whatsappChannels).where(eq(whatsappChannels.id, routeId))
    if (!row) return
    const stored = storedOf(row)
    stored.remote[update.name] = {
      status: STATUS_OF[update.event.toUpperCase()] ?? 'pending',
      reason: update.reason,
    }
    await tx
      .update(whatsappChannels)
      .set({ templatesState: stored })
      .where(eq(whatsappChannels.id, routeId))
  })
}

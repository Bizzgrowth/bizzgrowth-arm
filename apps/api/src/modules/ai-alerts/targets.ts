import {
  AI_ALERT_MAX_TARGETS,
  AI_ALERT_PLATFORM_TOPICS,
  AI_ALERT_TENANT_TOPICS,
  type AiAlertGroups,
  type AiAlertsConfig,
  type AiAlertTarget,
  type AiAlertTargetKind,
  type AiAlertTargetUpdate,
  type AiAlertTestResult,
  type AiAlertTopic,
  aiAlertInvalidValueMessage,
  type aiAlertTargetInputSchema,
  normalizeAlertTarget,
} from '@inmobiliaria/contracts'
import { and, asc, count, eq, isNull, type SQL } from 'drizzle-orm'
import type { z } from 'zod'
import type { Tx } from '../../db/client'
import { aiAlertTargets, platformAiAlerts } from '../../db/schema'
import { JOB_NAMES } from '../../integrations/runtime'
import { audit } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { auditPlatform, type PlatformScope } from '../platform/service/common'
import {
  type AlertDeps,
  alertChannel,
  alertWindowMinutes,
  sendToTarget,
  type TargetRow,
} from './deliver'
import { inboxLink, testMessage } from './messages'

/*
 * Gestión de los DESTINOS de los avisos de la IA desde el panel: agregar, editar,
 * borrar, encender/apagar y probar. Plataforma (`tenant_id` NULL, superadministrador, como
 * sistema y con auditoría de plataforma) e inmobiliaria (su admin, con la RLS de la sesión y su
 * auditoría). Nada queda en código: los avisos leen la base en cada envío.
 */

type TargetInput = z.output<typeof aiAlertTargetInputSchema>
type Owner = { kind: 'platform'; scope: PlatformScope } | { kind: 'tenant'; scope: Scope }

const toTarget = (r: TargetRow): AiAlertTarget => ({
  id: r.id,
  kind: r.kind as AiAlertTargetKind,
  value: r.value,
  label: r.label,
  enabled: r.enabled,
  topics: r.topics as AiAlertTopic[],
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
})

/**
 * cada dueño solo admite sus temas. La plataforma: fallas de la IA y avisos del
 * servidor (`infra`; si no marca ninguno, fallas de la IA); la inmobiliaria: citas, atención,
 * fallas de la IA y copiloto del equipo (solo en grupos), nunca `infra`.
 */
const topicsFor = (o: Owner, topics: AiAlertTopic[], kind: string): AiAlertTopic[] => {
  const allowed: readonly AiAlertTopic[] =
    o.kind === 'platform' ? AI_ALERT_PLATFORM_TOPICS : AI_ALERT_TENANT_TOPICS
  // el copiloto se marca solo en GRUPOS (el chat directo se reconoce por la persona
  // autorizada, sin destino); en celulares y correos se quita.
  const kept = topics.filter((t) => allowed.includes(t) && !(t === 'copilot' && kind !== 'group'))
  return kept.length ? kept : ['ai_failures']
}

const ownerFilter = (o: Owner): SQL =>
  o.kind === 'platform'
    ? isNull(aiAlertTargets.tenantId)
    : eq(aiAlertTargets.tenantId, o.scope.auth.tenant.id)

/** Transacción del dueño: sistema para la plataforma, RLS de la sesión para la inmobiliaria. */
function run<T>(deps: AlertDeps, o: Owner, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return o.kind === 'platform' ? deps.data.withSystem(fn) : o.scope.db.run(fn)
}

function auditOf(
  o: Owner,
  tx: Tx,
  action: string,
  entityId: string,
  diff: Record<string, unknown>,
) {
  if (o.kind === 'platform') {
    return auditPlatform(tx, o.scope, {
      tenantId: null,
      action,
      entity: 'ai_alert_target',
      entityId,
      diff,
    })
  }
  return audit(tx, o.scope, { action, entity: 'ai_alert_target', entityId, diff })
}

/** Destino con el valor oculto a medias para la auditoría (nunca el correo o número entero). */
const hint = (v: string) => (v.length <= 6 ? '•••' : `${v.slice(0, 3)}•••${v.slice(-3)}`)

export async function getConfig(deps: AlertDeps, o: Owner): Promise<AiAlertsConfig> {
  const rows = await run(deps, o, (tx) =>
    tx.select().from(aiAlertTargets).where(ownerFilter(o)).orderBy(asc(aiAlertTargets.createdAt)),
  )
  return {
    targets: rows.map(toTarget),
    windowMinutes: await alertWindowMinutes(deps),
    emailConfigured: deps.email.configured,
  }
}

export async function setWindow(
  deps: AlertDeps,
  scope: PlatformScope,
  windowMinutes: number,
): Promise<AiAlertsConfig> {
  await deps.data.withSystem(async (tx) => {
    await tx
      .insert(platformAiAlerts)
      .values({ id: 1, windowMinutes, updatedBy: scope.actor.userId })
      .onConflictDoUpdate({
        target: platformAiAlerts.id,
        set: { windowMinutes, updatedBy: scope.actor.userId },
      })
    await auditPlatform(tx, scope, {
      tenantId: null,
      action: 'ai_alerts.window_updated',
      entity: 'ai_alerts',
      entityId: 'platform',
      diff: { windowMinutes },
    })
  })
  return getConfig(deps, { kind: 'platform', scope })
}

/**
 * un GRUPO con el tema copiloto → resolver el LID propio de la línea en ese grupo (en
 * WhatsApp la mención llega por LID). Fuera de la transacción y sin frenar el guardado.
 */
async function resolveLineInGroup(deps: AlertDeps, o: Owner, t: AiAlertTarget) {
  if (o.kind === 'platform' || t.kind !== 'group' || !t.enabled || !t.topics.includes('copilot')) {
    return
  }
  const tenantId = o.scope.auth.tenant.id
  await deps.integrations.queue
    .send(
      JOB_NAMES.copilotSelfLid,
      { tenantId, group: t.value, label: t.label ?? null },
      { singletonKey: `${tenantId}:${t.value}` },
    )
    .catch((err: unknown) =>
      deps.logger.warn({ err: String(err), tenantId }, 'copiloto: no se encoló el LID de la línea'),
    )
}

export async function createTarget(
  deps: AlertDeps,
  o: Owner,
  input: TargetInput,
): Promise<AiAlertTarget> {
  const created = await createTargetRow(deps, o, input)
  await resolveLineInGroup(deps, o, created)
  return created
}

async function createTargetRow(
  deps: AlertDeps,
  o: Owner,
  input: TargetInput,
): Promise<AiAlertTarget> {
  return run(deps, o, async (tx) => {
    const [n] = await tx.select({ n: count() }).from(aiAlertTargets).where(ownerFilter(o))
    if ((n?.n ?? 0) >= AI_ALERT_MAX_TARGETS) {
      throw errors.conflict(`Máximo ${AI_ALERT_MAX_TARGETS} destinos`)
    }
    const dup = await tx
      .select({ id: aiAlertTargets.id })
      .from(aiAlertTargets)
      .where(
        and(
          ownerFilter(o),
          eq(aiAlertTargets.kind, input.kind),
          eq(aiAlertTargets.value, input.value),
        ),
      )
    if (dup.length) throw errors.conflict('Ese destino ya está en la lista')
    const userId = o.kind === 'platform' ? o.scope.actor.userId : o.scope.auth.userId
    const [row] = await tx
      .insert(aiAlertTargets)
      .values({
        tenantId: o.kind === 'platform' ? null : o.scope.auth.tenant.id,
        kind: input.kind,
        value: input.value,
        label: input.label,
        enabled: input.enabled,
        topics: topicsFor(o, input.topics, input.kind),
        createdBy: userId,
        updatedBy: userId,
      })
      .returning()
    if (!row) throw new Error('no se creó el destino')
    await auditOf(o, tx, 'ai_alert_target.created', row.id, {
      kind: row.kind,
      value: hint(row.value),
      enabled: row.enabled,
      topics: row.topics,
    })
    return toTarget(row)
  })
}

async function findOwned(tx: Tx, o: Owner, id: string): Promise<TargetRow> {
  const [row] = await tx
    .select()
    .from(aiAlertTargets)
    .where(and(ownerFilter(o), eq(aiAlertTargets.id, id)))
  if (!row) throw errors.notFound('Destino')
  return row
}

export async function updateTarget(
  deps: AlertDeps,
  o: Owner,
  id: string,
  patch: AiAlertTargetUpdate,
): Promise<AiAlertTarget> {
  const updated = await updateTargetRow(deps, o, id, patch)
  await resolveLineInGroup(deps, o, updated)
  return updated
}

async function updateTargetRow(
  deps: AlertDeps,
  o: Owner,
  id: string,
  patch: AiAlertTargetUpdate,
): Promise<AiAlertTarget> {
  return run(deps, o, async (tx) => {
    const row = await findOwned(tx, o, id)
    const kind = row.kind as AiAlertTargetKind
    let value: string | undefined
    if (patch.value !== undefined) {
      const v = normalizeAlertTarget(kind, patch.value)
      if (!v) {
        throw errors.validation('Datos inválidos', [
          { path: ['value'], message: aiAlertInvalidValueMessage(kind), code: 'custom' },
        ])
      }
      value = v
    }
    const [updated] = await tx
      .update(aiAlertTargets)
      .set({
        ...(value !== undefined ? { value } : {}),
        ...(patch.label !== undefined ? { label: patch.label || null } : {}),
        ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
        ...(patch.topics !== undefined ? { topics: topicsFor(o, patch.topics, row.kind) } : {}),
        updatedBy: o.kind === 'platform' ? o.scope.actor.userId : o.scope.auth.userId,
      })
      .where(eq(aiAlertTargets.id, row.id))
      .returning()
    if (!updated) throw errors.notFound('Destino')
    await auditOf(o, tx, 'ai_alert_target.updated', row.id, {
      ...(value !== undefined ? { value: hint(value) } : {}),
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(patch.topics !== undefined ? { topics: updated.topics } : {}),
    })
    return toTarget(updated)
  })
}

export async function deleteTarget(
  deps: AlertDeps,
  o: Owner,
  id: string,
): Promise<{ id: string; deleted: true }> {
  return run(deps, o, async (tx) => {
    const row = await findOwned(tx, o, id)
    await tx.delete(aiAlertTargets).where(eq(aiAlertTargets.id, row.id))
    await auditOf(o, tx, 'ai_alert_target.deleted', row.id, {
      kind: row.kind,
      value: hint(row.value),
    })
    return { id: row.id, deleted: true as const }
  })
}

/** «Enviar prueba» a UN destino (el WhatsApp sale por el número conectado de `tenantId`). */
export async function testTarget(
  deps: AlertDeps,
  o: Owner,
  id: string,
  tenantId: string | null,
): Promise<AiAlertTestResult> {
  const row = await run(deps, o, (tx) => findOwned(tx, o, id))
  if (!row.enabled) return { status: 'disabled' }
  const via = o.kind === 'tenant' ? o.scope.auth.tenant.id : tenantId
  const channel = row.kind === 'email' ? null : await alertChannel(deps, via).catch(() => null)
  const owner = o.kind === 'tenant' ? o.scope.auth.tenant.name : 'plataforma'
  const status = await sendToTarget(
    deps,
    row,
    testMessage(owner, inboxLink(deps.env.PUBLIC_APP_URL), row.topics),
    channel,
  )
  return { status }
}

/** Grupos del número conectado de la inmobiliaria (o `available: false` para pegar el id). */
export async function listGroups(deps: AlertDeps, scope: Scope): Promise<AiAlertGroups> {
  const channel = await alertChannel(deps, scope.auth.tenant.id).catch(() => null)
  if (!channel?.provider.listGroups) return { available: false, groups: [] }
  try {
    return { available: true, groups: await channel.provider.listGroups() }
  } catch (err) {
    scope.log.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'no se pudieron listar los grupos',
    )
    return { available: false, groups: [] }
  }
}

import { randomUUID } from 'node:crypto'
import {
  type Deleted,
  type Paginated,
  paginated,
  WEBHOOK_MAX_ENDPOINTS,
  WEBHOOK_PREVIOUS_SECRET_HOURS,
  WEBHOOK_TEST_EVENT,
  type WebhookDelivery,
  type WebhookDeliveryListQuery,
  type WebhookEndpoint,
  type WebhookEndpointCreated,
  type WebhookEndpointCreateInput,
  type WebhookEndpointUpdateInput,
} from '@inmobiliaria/contracts'
import { eq } from 'drizzle-orm'
import { webhookDeliveries } from '../../db/schema'
import { audit, shallowDiff } from '../../lib/audit'
import { errors } from '../../lib/errors'
import type { Scope } from '../../lib/scope'
import { attemptDelivery, buildEventBody, secretAad, type WebhookDeps } from './dispatcher'
import { toDelivery, toEndpoint } from './mappers'
import * as repo from './repo'
import { generateWebhookSecret } from './signature'
import { assertSafeWebhookUrl, targetPolicyFromEnv, UnsafeWebhookTargetError } from './ssrf'

/*
 * Gestión de webhooks salientes (`/v1/webhook-endpoints`, solo admin; RLS igual).
 * El secreto `whsec_…` se genera aquí, se guarda cifrado y se devuelve UNA vez (crear/rotar).
 * La URL se valida contra SSRF (forma + DNS) antes de abrir la transacción.
 * Auditoría: `webhook_endpoint.{created,updated,secret_rotated,deleted,test_sent}` y
 * `webhook_delivery.retried` (nunca el secreto: solo su prefijo).
 */

const NOT_FOUND = 'Webhook'

async function assertUrl(deps: WebhookDeps, url: string): Promise<string> {
  try {
    return (await assertSafeWebhookUrl(url, targetPolicyFromEnv(deps.env))).toString()
  } catch (err) {
    if (err instanceof UnsafeWebhookTargetError) {
      throw errors.validation(err.message, [{ path: ['url'], message: err.message }])
    }
    throw err
  }
}

export async function listEndpoints(scope: Scope): Promise<{ items: WebhookEndpoint[] }> {
  const rows = await scope.db.read((tx) => repo.listEndpoints(tx))
  return { items: rows.map(toEndpoint) }
}

export async function getEndpoint(scope: Scope, id: string): Promise<WebhookEndpoint> {
  const row = await scope.db.read((tx) => repo.findEndpoint(tx, id))
  if (!row) throw errors.notFound(NOT_FOUND)
  return toEndpoint(row)
}

export async function createEndpoint(
  deps: WebhookDeps,
  scope: Scope,
  input: WebhookEndpointCreateInput,
): Promise<WebhookEndpointCreated> {
  const url = await assertUrl(deps, input.url)
  const tenantId = scope.auth.tenant.id
  const id = randomUUID()
  const { secret, prefix } = generateWebhookSecret()
  return scope.db.run(async (tx) => {
    if ((await repo.countEndpoints(tx)) >= WEBHOOK_MAX_ENDPOINTS) {
      throw errors.conflict(`Puedes tener hasta ${WEBHOOK_MAX_ENDPOINTS} webhooks`)
    }
    const row = await repo.insertEndpoint(tx, {
      id,
      tenantId,
      url,
      description: input.description ?? null,
      events: input.events,
      secretEncrypted: deps.cipher.encryptJson(secret, secretAad(tenantId, id)),
      secretPrefix: prefix,
      createdBy: scope.auth.userId,
    })
    await audit(tx, scope, {
      action: 'webhook_endpoint.created',
      entity: 'webhook_endpoint',
      entityId: id,
      diff: { url, events: input.events, prefix },
    })
    return { ...toEndpoint(row), secret }
  })
}

export async function updateEndpoint(
  deps: WebhookDeps,
  scope: Scope,
  id: string,
  input: WebhookEndpointUpdateInput,
): Promise<WebhookEndpoint> {
  const url = input.url !== undefined ? await assertUrl(deps, input.url) : undefined
  const now = deps.integrations.clock.now()
  return scope.db.run(async (tx) => {
    const before = await repo.findEndpoint(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    const patch: Partial<repo.EndpointInsert> = {}
    if (url !== undefined) patch.url = url
    if (input.description !== undefined) patch.description = input.description ?? null
    if (input.events !== undefined) patch.events = input.events
    if (input.enabled === true && before.status !== 'active') {
      // Reactivar: racha de fallos en cero.
      Object.assign(patch, {
        status: 'active',
        disabledReason: null,
        disabledAt: null,
        consecutiveFailures: 0,
        failingSince: null,
      })
    } else if (input.enabled === false && before.status === 'active') {
      Object.assign(patch, { status: 'disabled', disabledReason: 'manual', disabledAt: now })
    }
    const after = Object.keys(patch).length ? await repo.updateEndpoint(tx, id, patch) : before
    if (!after) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'webhook_endpoint.updated',
      entity: 'webhook_endpoint',
      entityId: id,
      diff: shallowDiff(toEndpoint(before), toEndpoint(after), [
        'url',
        'description',
        'events',
        'status',
      ]),
    })
    return toEndpoint(after)
  })
}

/** Secreto nuevo (UNA vez). El anterior sigue firmando WEBHOOK_PREVIOUS_SECRET_HOURS. */
export async function rotateSecret(
  deps: WebhookDeps,
  scope: Scope,
  id: string,
): Promise<WebhookEndpointCreated> {
  const { secret, prefix } = generateWebhookSecret()
  const now = deps.integrations.clock.now()
  return scope.db.run(async (tx) => {
    const before = await repo.findEndpoint(tx, id)
    if (!before) throw errors.notFound(NOT_FOUND)
    const aad = secretAad(before.tenantId, id)
    const row = await repo.updateEndpoint(tx, id, {
      secretEncrypted: deps.cipher.encryptJson(secret, aad),
      secretPrefix: prefix,
      previousSecretEncrypted: before.secretEncrypted,
      previousSecretExpiresAt: new Date(now.getTime() + WEBHOOK_PREVIOUS_SECRET_HOURS * 3_600_000),
    })
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'webhook_endpoint.secret_rotated',
      entity: 'webhook_endpoint',
      entityId: id,
      diff: { previousPrefix: before.secretPrefix, prefix },
    })
    return { ...toEndpoint(row), secret }
  })
}

export async function deleteEndpoint(scope: Scope, id: string): Promise<Deleted> {
  return scope.db.run(async (tx) => {
    const row = await repo.removeEndpoint(tx, id)
    if (!row) throw errors.notFound(NOT_FOUND)
    await audit(tx, scope, {
      action: 'webhook_endpoint.deleted',
      entity: 'webhook_endpoint',
      entityId: id,
      diff: { url: row.url },
    })
    return { id, deleted: true as const }
  })
}

export async function listDeliveries(
  scope: Scope,
  id: string,
  q: WebhookDeliveryListQuery,
): Promise<Paginated<WebhookDelivery>> {
  const { rows, total } = await scope.db.read(async (tx) => {
    if (!(await repo.findEndpoint(tx, id))) throw errors.notFound(NOT_FOUND)
    return repo.listDeliveries(tx, id, q)
  })
  return paginated(rows.map(toDelivery), total, q)
}

/**
 * "Enviar prueba": evento `webhook.test` firmado, enviado AHORA (un intento, sin reintentos ni
 * efecto en la racha de fallos). Funciona aunque el endpoint esté desactivado (para comprobarlo
 * antes de reactivarlo).
 */
export async function sendTest(
  deps: WebhookDeps,
  scope: Scope,
  id: string,
): Promise<WebhookDelivery> {
  const tenantId = scope.auth.tenant.id
  const now = deps.integrations.clock.now()
  const { endpoint, delivery } = await scope.db.run(async (tx) => {
    const endpoint = await repo.findEndpoint(tx, id)
    if (!endpoint) throw errors.notFound(NOT_FOUND)
    const eventId = `test_${randomUUID()}`
    const body = buildEventBody({
      id: eventId,
      type: WEBHOOK_TEST_EVENT,
      createdAt: now,
      tenantId,
      data: { message: 'Prueba de webhook desde Bizzgrowth ARM', endpointId: id },
    })
    const [delivery] = await tx
      .insert(webhookDeliveries)
      .values({
        tenantId,
        endpointId: id,
        eventId,
        eventType: WEBHOOK_TEST_EVENT,
        payload: body,
        isTest: true,
        attempts: 1,
        // Fuera de la cola: se envía aquí mismo.
        nextAttemptAt: null,
        lastAttemptAt: now,
      })
      .returning()
    if (!delivery) throw new Error('No se pudo registrar la prueba')
    await audit(tx, scope, {
      action: 'webhook_endpoint.test_sent',
      entity: 'webhook_endpoint',
      entityId: id,
      diff: { deliveryId: delivery.id },
    })
    return { endpoint, delivery }
  })
  const result = await attemptDelivery(deps, delivery, endpoint)
  return toDelivery(result)
}

/** Reenviar una entrega terminada (dead-letter o ya entregada) mientras se conserve el cuerpo. */
export async function retryDelivery(
  deps: WebhookDeps,
  scope: Scope,
  id: string,
  deliveryId: string,
): Promise<WebhookDelivery> {
  const now = deps.integrations.clock.now()
  const row = await scope.db.run(async (tx) => {
    const endpoint = await repo.findEndpoint(tx, id)
    if (!endpoint) throw errors.notFound(NOT_FOUND)
    const delivery = await repo.findDelivery(tx, id, deliveryId)
    if (!delivery) throw errors.notFound('Entrega')
    if (endpoint.status !== 'active') {
      throw errors.invalidState('Reactiva el webhook antes de reenviar')
    }
    if (delivery.status === 'pending' || delivery.status === 'retrying') {
      throw errors.invalidState('La entrega ya está en cola')
    }
    if (delivery.payload === null) {
      throw errors.invalidState('El cuerpo de este evento ya no se conserva')
    }
    const [updated] = await tx
      .update(webhookDeliveries)
      .set({
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now,
        completedAt: null,
        lastError: null,
      })
      .where(eq(webhookDeliveries.id, deliveryId))
      .returning()
    if (!updated) throw errors.notFound('Entrega')
    await audit(tx, scope, {
      action: 'webhook_delivery.retried',
      entity: 'webhook_delivery',
      entityId: deliveryId,
      diff: { endpointId: id, eventId: delivery.eventId, previousStatus: delivery.status },
    })
    return updated
  })
  return toDelivery(row)
}

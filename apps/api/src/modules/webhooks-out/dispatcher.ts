import {
  WEBHOOK_DELIVERY_HEADER,
  WEBHOOK_EVENT_HEADER,
  WEBHOOK_EVENT_ID_HEADER,
  WEBHOOK_SIGNATURE_HEADER,
  type WebhookEvent,
} from '@inmobiliaria/contracts'
import { and, eq, inArray, isNotNull, lt, lte, sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { type outboxEvents, webhookDeliveries, webhookEndpoints } from '../../db/schema'
import type { Clock } from '../../integrations/runtime'
import { auditSystem } from '../../lib/audit'
import { type DomainEventMap, emitDomainEvent } from '../../lib/domain-events'
import { type AdminNoticeDeps, emailTenantAdmins } from '../billing/admin-notice'
import { isWebhookEventType } from './mappers'
import type { DeliveryRow, EndpointRow } from './repo'
import { httpWebhookSender, type WebhookSender } from './sender'
import { signatureHeader } from './signature'
import { targetPolicyFromEnv } from './ssrf'

/*
 * Entregas de webhooks salientes, montadas sobre el outbox:
 *  1. FAN-OUT: el despachador del outbox (`jobs/outbox.ts`), antes del manejador de cada evento,
 *     crea una fila en `webhook_deliveries` por endpoint ACTIVO del MISMO tenant suscrito a ese
 *     tipo (idempotente: único `(endpoint_id, event_id)`, así un reintento del outbox no duplica).
 *  2. ENTREGA: `dispatchWebhookDeliveries` reclama lotes (`FOR UPDATE SKIP LOCKED` + arriendo),
 *     firma con HMAC-SHA256 y envía con la IP validada (SSRF). 2xx → `succeeded`; otro → reintento
 *     con backoff exponencial (1 min · 3^(n-1), máx. 12 h, ±10 %) hasta WEBHOOK_MAX_ATTEMPTS →
 *     `dead` (dead-letter, se puede reenviar a mano desde la UI mientras haya cuerpo).
 *  3. DESACTIVACIÓN AUTOMÁTICA: WEBHOOK_DISABLE_AFTER_FAILURES intentos fallidos seguidos y al
 *     menos WEBHOOK_DISABLE_MIN_HOURS fallando → endpoint `disabled` (`failures`), sus entregas
 *     pendientes pasan a `dead`, auditoría y correo a los admins (`webhook.endpoint_disabled`).
 * Corre en un bucle propio (`startWebhookLoop`, sondeo WEBHOOK_POLL_MS + aviso del fan-out) y en
 * el cron de respaldo del outbox. Los envíos de prueba no reintentan ni cuentan como fallos.
 */

export type WebhookDeps = Pick<AppDeps, 'env' | 'data' | 'cipher' | 'logger'> & {
  integrations: { clock: Clock }
}

/** Transporte HTTP (sustituible en pruebas). */
export const webhookTransport: { send: WebhookSender } = { send: httpWebhookSender }

const USER_AGENT = 'BizzgrowthARM-Webhooks/1.0'
const MIN = 60_000

type OutboxRow = typeof outboxEvents.$inferSelect

export function secretAad(tenantId: string, endpointId: string): string {
  return `${tenantId}:webhook_endpoint:${endpointId}`
}

/** Cuerpo que recibe el cliente (también para "Enviar prueba"). */
export function buildEventBody(ev: {
  id: string
  type: string
  createdAt: Date
  tenantId: string
  data: Record<string, unknown>
}): WebhookEvent {
  return {
    id: ev.id,
    type: ev.type as WebhookEvent['type'],
    createdAt: ev.createdAt.toISOString(),
    tenantId: ev.tenantId,
    data: ev.data,
  }
}

/** Backoff tras el intento `n` (1-indexado): 1, 3, 9, 27, 81 min, 4 h, 12 h… con ±10 %. */
export function webhookBackoffMs(attempt: number, jitter = Math.random()): number {
  const base = Math.min(12 * 60 * MIN, MIN * 3 ** Math.max(0, attempt - 1))
  return Math.round(base * (0.9 + 0.2 * jitter))
}

let wakeLoop: (() => void) | null = null

/** Fan-out de un evento del outbox a los endpoints suscritos de su tenant. */
export async function fanOutWebhooks(deps: Pick<WebhookDeps, 'data'>, ev: OutboxRow) {
  if (!isWebhookEventType(ev.type)) return 0
  const body = buildEventBody({
    id: ev.id,
    type: ev.type,
    createdAt: ev.createdAt,
    tenantId: ev.tenantId,
    data: (ev.payload ?? {}) as Record<string, unknown>,
  })
  const inserted = await deps.data.withSystem(async (tx) => {
    const endpoints = await tx
      .select({ id: webhookEndpoints.id })
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.tenantId, ev.tenantId),
          eq(webhookEndpoints.status, 'active'),
          sql`${webhookEndpoints.events} @> array[${ev.type}]::text[]`,
        ),
      )
    if (endpoints.length === 0) return 0
    const rows = await tx
      .insert(webhookDeliveries)
      .values(
        endpoints.map((e) => ({
          tenantId: ev.tenantId,
          endpointId: e.id,
          eventId: ev.id,
          eventType: ev.type,
          payload: body,
        })),
      )
      .onConflictDoNothing({ target: [webhookDeliveries.endpointId, webhookDeliveries.eventId] })
      .returning({ id: webhookDeliveries.id })
    return rows.length
  })
  if (inserted > 0) wakeLoop?.()
  return inserted
}

/** Secretos vigentes para firmar (el actual y, si no venció, el anterior). */
function signingSecrets(deps: Pick<WebhookDeps, 'cipher'>, ep: EndpointRow, now: Date): string[] {
  const aad = secretAad(ep.tenantId, ep.id)
  const out = [deps.cipher.decryptJson<string>(ep.secretEncrypted, aad)]
  if (
    ep.previousSecretEncrypted &&
    ep.previousSecretExpiresAt &&
    ep.previousSecretExpiresAt > now
  ) {
    out.push(deps.cipher.decryptJson<string>(ep.previousSecretEncrypted, aad))
  }
  return out
}

/** Marca la entrega como terminada sin enviar (endpoint desactivado, cuerpo vencido…). */
async function closeWithoutSending(deps: WebhookDeps, row: DeliveryRow, reason: string) {
  const now = deps.integrations.clock.now()
  const [updated] = await deps.data.withSystem((tx) =>
    tx
      .update(webhookDeliveries)
      .set({ status: 'dead', lastError: reason, completedAt: now, nextAttemptAt: null })
      .where(eq(webhookDeliveries.id, row.id))
      .returning(),
  )
  return updated ?? row
}

/**
 * Un intento de entrega de una fila ya reclamada (`attempts` ya incrementado). Devuelve la fila
 * actualizada. `endpoint` opcional (si no, se lee).
 */
export async function attemptDelivery(
  deps: WebhookDeps,
  row: DeliveryRow,
  endpoint?: EndpointRow | null,
): Promise<DeliveryRow> {
  const ep =
    endpoint ??
    (
      await deps.data.withSystem((tx) =>
        tx
          .select()
          .from(webhookEndpoints)
          .where(
            and(
              eq(webhookEndpoints.id, row.endpointId),
              eq(webhookEndpoints.tenantId, row.tenantId),
            ),
          ),
      )
    )[0] ??
    null
  if (!ep) return closeWithoutSending(deps, row, 'El endpoint ya no existe')
  if (ep.status !== 'active' && !row.isTest) {
    return closeWithoutSending(deps, row, 'Endpoint desactivado')
  }
  if (row.payload === null) {
    return closeWithoutSending(deps, row, 'El cuerpo del evento ya no se conserva')
  }
  const now = deps.integrations.clock.now()
  let secrets: string[]
  try {
    secrets = signingSecrets(deps, ep, now)
  } catch {
    return closeWithoutSending(deps, row, 'No se pudo leer el secreto de firma: rótalo')
  }
  const body = JSON.stringify(row.payload)
  const timestamp = Math.floor(now.getTime() / 1000)
  const res = await webhookTransport.send({
    url: ep.url,
    body,
    timeoutMs: deps.env.WEBHOOK_TIMEOUT_MS,
    policy: targetPolicyFromEnv(deps.env),
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'User-Agent': USER_AGENT,
      [WEBHOOK_EVENT_HEADER]: row.eventType,
      [WEBHOOK_EVENT_ID_HEADER]: row.eventId,
      [WEBHOOK_DELIVERY_HEADER]: row.id,
      [WEBHOOK_SIGNATURE_HEADER]: signatureHeader(secrets, timestamp, body),
    },
  })
  const done = deps.integrations.clock.now()
  const final = res.ok || row.isTest || row.attempts >= deps.env.WEBHOOK_MAX_ATTEMPTS
  return deps.data.withSystem(async (tx) => {
    const [updated] = await tx
      .update(webhookDeliveries)
      .set({
        status: res.ok ? 'succeeded' : final ? 'dead' : 'retrying',
        responseStatus: res.status,
        durationMs: res.durationMs,
        lastError: res.error,
        lastAttemptAt: now,
        completedAt: final ? done : null,
        nextAttemptAt: final ? null : new Date(done.getTime() + webhookBackoffMs(row.attempts)),
      })
      .where(eq(webhookDeliveries.id, row.id))
      .returning()
    if (!row.isTest) {
      if (res.ok) {
        await tx
          .update(webhookEndpoints)
          .set({ consecutiveFailures: 0, failingSince: null, lastSuccessAt: done })
          .where(eq(webhookEndpoints.id, ep.id))
      } else {
        await recordFailure(deps, tx, ep, done)
      }
    }
    return updated ?? row
  })
}

type SystemTx = Parameters<Parameters<WebhookDeps['data']['withSystem']>[0]>[0]

/** Suma un fallo al endpoint y lo desactiva si la racha supera el umbral (una sola vez). */
async function recordFailure(deps: WebhookDeps, tx: SystemTx, ep: EndpointRow, now: Date) {
  const [after] = await tx
    .update(webhookEndpoints)
    .set({
      consecutiveFailures: sql`${webhookEndpoints.consecutiveFailures} + 1`,
      failingSince: sql`coalesce(${webhookEndpoints.failingSince}, ${now.toISOString()}::timestamptz)`,
      lastFailureAt: now,
    })
    .where(eq(webhookEndpoints.id, ep.id))
    .returning()
  if (after?.status !== 'active') return
  const minFailingMs = deps.env.WEBHOOK_DISABLE_MIN_HOURS * 60 * MIN
  const failingFor = after.failingSince ? now.getTime() - after.failingSince.getTime() : 0
  if (
    after.consecutiveFailures < deps.env.WEBHOOK_DISABLE_AFTER_FAILURES ||
    failingFor < minFailingMs
  ) {
    return
  }
  const [disabled] = await tx
    .update(webhookEndpoints)
    .set({ status: 'disabled', disabledReason: 'failures', disabledAt: now })
    .where(and(eq(webhookEndpoints.id, ep.id), eq(webhookEndpoints.status, 'active')))
    .returning({ id: webhookEndpoints.id })
  if (!disabled) return
  await tx
    .update(webhookDeliveries)
    .set({
      status: 'dead',
      lastError: 'Endpoint desactivado por fallos seguidos',
      completedAt: now,
      nextAttemptAt: null,
    })
    .where(
      and(
        eq(webhookDeliveries.endpointId, ep.id),
        inArray(webhookDeliveries.status, ['pending', 'retrying']),
      ),
    )
  await auditSystem(tx, {
    tenantId: ep.tenantId,
    action: 'webhook_endpoint.auto_disabled',
    entity: 'webhook_endpoint',
    entityId: ep.id,
    diff: { url: ep.url, failures: after.consecutiveFailures },
  })
  await emitDomainEvent(tx, ep.tenantId, 'webhook.endpoint_disabled', {
    endpointId: ep.id,
    failures: after.consecutiveFailures,
  })
  deps.logger.warn(
    { tenantId: ep.tenantId, endpointId: ep.id, failures: after.consecutiveFailures },
    'webhook desactivado por fallos seguidos',
  )
}

/** Procesa un lote de entregas vencidas. */
export async function dispatchWebhookDeliveries(
  deps: WebhookDeps,
  /** `tenantIds`: acota el lote a esos tenants (pruebas: nunca tocar las entregas del seed). */
  opts: { limit?: number; tenantIds?: readonly string[] } = {},
): Promise<{ succeeded: number; retrying: number; dead: number }> {
  const now = deps.integrations.clock.now()
  const lease = new Date(now.getTime() + deps.env.WEBHOOK_TIMEOUT_MS * 2 + MIN)
  const batch = await deps.data.withSystem((tx) =>
    tx
      .update(webhookDeliveries)
      .set({ attempts: sql`${webhookDeliveries.attempts} + 1`, nextAttemptAt: lease })
      .where(
        inArray(
          webhookDeliveries.id,
          tx
            .select({ id: webhookDeliveries.id })
            .from(webhookDeliveries)
            .where(
              and(
                inArray(webhookDeliveries.status, ['pending', 'retrying']),
                lte(webhookDeliveries.nextAttemptAt, now),
                opts.tenantIds
                  ? inArray(webhookDeliveries.tenantId, [...opts.tenantIds])
                  : undefined,
              ),
            )
            .orderBy(webhookDeliveries.nextAttemptAt)
            .limit(opts.limit ?? 20)
            .for('update', { skipLocked: true }),
        ),
      )
      .returning(),
  )
  const out = { succeeded: 0, retrying: 0, dead: 0 }
  const results = await Promise.allSettled(batch.map((row) => attemptDelivery(deps, row)))
  for (const [i, r] of results.entries()) {
    if (r.status === 'rejected') {
      // Error propio (no del destino): la entrega queda con el arriendo y se reintenta después.
      deps.logger.error({ err: r.reason, deliveryId: batch[i]?.id }, 'entrega de webhook falló')
      continue
    }
    if (r.value.status === 'succeeded') out.succeeded++
    else if (r.value.status === 'retrying') out.retrying++
    else out.dead++
  }
  return out
}

/** Bucle del despachador de entregas. Devuelve la función de parada. */
export function startWebhookLoop(deps: WebhookDeps): () => Promise<void> {
  let stopped = false
  let running = false
  let again = false
  const tick = async () => {
    if (stopped) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        const r = await dispatchWebhookDeliveries(deps)
        if (r.succeeded + r.retrying + r.dead >= 20) again = true
      } while (again && !stopped)
    } catch (err) {
      deps.logger.error({ err }, 'despachador de webhooks falló')
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void tick(), deps.env.WEBHOOK_POLL_MS)
  wakeLoop = () => void tick()
  void tick()
  return async () => {
    stopped = true
    wakeLoop = null
    clearInterval(timer)
  }
}

/** Mantenimiento: borra cuerpos viejos y el registro vencido. */
export async function purgeWebhookDeliveries(
  deps: Pick<WebhookDeps, 'data' | 'env' | 'integrations'>,
  /** `tenantIds`: acota la purga a esos tenants (pruebas: el seed no se toca). */
  opts: { tenantIds?: readonly string[] } = {},
): Promise<{ payloads: number; deleted: number }> {
  const now = deps.integrations.clock.now().getTime()
  const day = 24 * 60 * MIN
  const scope = opts.tenantIds
    ? inArray(webhookDeliveries.tenantId, [...opts.tenantIds])
    : undefined
  return deps.data.withSystem(async (tx) => {
    const payloads = await tx
      .update(webhookDeliveries)
      .set({ payload: null })
      .where(
        and(
          scope,
          isNotNull(webhookDeliveries.payload),
          inArray(webhookDeliveries.status, ['succeeded', 'dead']),
          lt(
            webhookDeliveries.createdAt,
            new Date(now - deps.env.WEBHOOK_PAYLOAD_RETENTION_DAYS * day),
          ),
        ),
      )
      .returning({ id: webhookDeliveries.id })
    const deleted = await tx
      .delete(webhookDeliveries)
      .where(
        and(
          scope,
          lt(
            webhookDeliveries.createdAt,
            new Date(now - deps.env.WEBHOOK_DELIVERY_RETENTION_DAYS * day),
          ),
        ),
      )
      .returning({ id: webhookDeliveries.id })
    return { payloads: payloads.length, deleted: deleted.length }
  })
}

/** Manejador del outbox `webhook.endpoint_disabled`: correo a los administradores. */
export async function sendEndpointDisabledNotice(
  deps: AdminNoticeDeps,
  tenantId: string,
  p: DomainEventMap['webhook.endpoint_disabled'],
): Promise<void> {
  const [ep] = await deps.data.withSystem((tx) =>
    tx
      .select({ url: webhookEndpoints.url })
      .from(webhookEndpoints)
      .where(and(eq(webhookEndpoints.id, p.endpointId), eq(webhookEndpoints.tenantId, tenantId))),
  )
  if (!ep) return
  await emailTenantAdmins(deps, tenantId, (name) => ({
    subject: `${name}: desactivamos un webhook que no responde`,
    title: 'Un webhook quedó desactivado',
    intro: [
      `El endpoint ${ep.url} falló ${p.failures} veces seguidas, así que dejamos de enviarle eventos.`,
      'Revisa que tu servidor responda con un código 2xx y reactívalo desde Conectores › API keys y webhooks. Puedes usar "Enviar prueba" para comprobarlo.',
    ],
    cta: { label: 'Revisar webhooks', path: '/conectores?tab=api' },
  }))
}

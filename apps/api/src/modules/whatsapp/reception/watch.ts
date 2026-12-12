import { and, eq, isNull, sql } from 'drizzle-orm'
import type { Tx } from '../../../db/client'
import { tenants, whatsappChannels, whatsappNumbers, whatsappReception } from '../../../db/schema'
import { publishEvent } from '../../../realtime/hub'
import { type AlertDeps, deliverAlert } from '../../ai-alerts/deliver'
import { inboxLink } from '../../ai-alerts/messages'
import { logStep } from '../../messaging/store'
import { readSettings } from '../../settings/mappers'
import { type ChannelRow, toRuntime } from '../channels/shared'
import {
  lineLabel,
  receptionLostMessage,
  receptionRecoveredMessage,
  settingsLink,
} from './messages'

/*
 * Trabajo `whatsapp-reception-watch` (cada 2 min): detecta la «sesión zombi» de una vía
 * por QR (Evolution) que figura conectada y envía, pero no recibe nada.
 *
 * SEÑAL (por vía conectada, con la vigilancia encendida en la inmobiliaria):
 *   hay un mensaje SALIENTE de la vía (asistente o equipo desde el CRM; no los ecos del celular)
 *   con id del proveedor, todavía en `sent` (sin entregado ni leído), enviado hace más de
 *   `threshold_minutes` y DESPUÉS del último evento que probó recepción (`last_inbound_event_at`,
 *   que incluye la confirmación del servidor de WhatsApp: un celular apagado no la frena).
 *   Piso: la última conexión de la vía y, como tope, 24 h atrás. Sin salientes no hay señal.
 * CICLO (un incidente por vía, sin bucles):
 *   1. señal → se abre el incidente (`since` = primer mensaje sin confirmar) y se reinicia la
 *      instancia UNA vez (`restart`, sin pedir QR);
 *   2. llega cualquier prueba de recepción después del reinicio → se cierra; si se había avisado,
 *      se avisa la recuperación;
 *   3. pasan `restart_wait_minutes` desde el reinicio (o desde la última reconexión) sin pruebas →
 *      se marca «Sin recepción» (visible en la tarjeta) y se avisa UNA vez a los destinos de los
 *      avisos (plataforma + inmobiliaria). Ningún aviso se repite mientras el incidente siga abierto;
 *      si se vuelve a vincular el QR y tampoco recibe, vuelve a verse «Sin recepción» sin otro aviso.
 * Apagar la vigilancia cierra el incidente sin avisar. Cada paso queda en el monitor
 * (`reception_watch`).
 */

/** Tope de antigüedad de los salientes que cuentan (24 h): lo viejo no dispara nada. */
const LOOKBACK_MS = 24 * 60 * 60_000

type Row = {
  channel: ChannelRow
  tenantName: string
  settings: unknown
  numberName: string
  numberPhone: string | null
  lastEvent: Date | null
  since: Date | null
  restartedAt: Date | null
  alertedAt: Date | null
}

export interface WatchSummary {
  checked: number
  restarted: number
  alerted: number
  recovered: number
}

const ms = (d: Date | null | undefined) => d?.getTime() ?? 0
const tzOf = (settings: unknown) => readSettings(settings).timezone

async function candidates(deps: AlertDeps): Promise<Row[]> {
  return deps.data.withSystem(
    (tx) =>
      tx
        .select({
          channel: whatsappChannels,
          tenantName: tenants.name,
          settings: tenants.settings,
          numberName: whatsappNumbers.name,
          numberPhone: whatsappNumbers.phoneE164,
          lastEvent: whatsappReception.lastInboundEventAt,
          since: whatsappReception.since,
          restartedAt: whatsappReception.restartedAt,
          alertedAt: whatsappReception.alertedAt,
        })
        .from(whatsappChannels)
        .innerJoin(tenants, eq(tenants.id, whatsappChannels.tenantId))
        .innerJoin(whatsappNumbers, eq(whatsappNumbers.id, whatsappChannels.numberId))
        .leftJoin(whatsappReception, eq(whatsappReception.channelId, whatsappChannels.id))
        .where(
          and(
            eq(whatsappChannels.provider, 'evolution'),
            eq(whatsappChannels.status, 'connected'),
            isNull(whatsappNumbers.archivedAt),
          ),
        ),
    { readOnly: true },
  )
}

/** Primer saliente sin confirmar posterior al piso y anterior al umbral (null = sin señal). */
async function firstUnconfirmed(deps: AlertDeps, r: Row, now: Date, thresholdMin: number) {
  const floor = new Date(
    Math.max(ms(r.lastEvent), ms(r.channel.connectedAt), now.getTime() - LOOKBACK_MS),
  ).toISOString()
  const cutoff = new Date(now.getTime() - thresholdMin * 60_000).toISOString()
  const [hit] = await deps.data.withSystem(
    (tx) =>
      tx.execute<{ first: string | null } & Record<string, unknown>>(sql`
        SELECT min(coalesce(m.sent_at, m.created_at)) AS first
          FROM public.messages m
         WHERE m.tenant_id = ${r.channel.tenantId}::uuid
           AND m.channel_id = ${r.channel.id}::uuid
           AND m.created_at > ${floor}::timestamptz - interval '1 hour'
           AND m.role = 'assistant'
           AND NOT m.human_via_provider
           AND m.whatsapp_message_id IS NOT NULL
           AND m.delivery_status = 'sent'
           AND m.delivered_at IS NULL AND m.read_at IS NULL
           AND coalesce(m.sent_at, m.created_at) > ${floor}::timestamptz
           AND coalesce(m.sent_at, m.created_at) <= ${cutoff}::timestamptz`),
    { readOnly: true },
  )
  return hit?.first ? new Date(hit.first) : null
}

/** La tarjeta del número se refresca (el estado de la vía no cambia: sigue «conectada»). */
const notifyPanel = (tx: Tx, r: Row) =>
  publishEvent(tx, r.channel.tenantId, 'whatsapp.status', {
    channelId: r.channel.id,
    status: 'connected',
    phoneNumber: r.channel.phoneNumber,
  })

const step = (deps: AlertDeps, r: Row, status: 'ok' | 'error', details: Record<string, unknown>) =>
  logStep(deps, {
    tenantId: r.channel.tenantId,
    step: 'reception_watch',
    status,
    details: { channelId: r.channel.id, ...details },
  })

/** Abre el incidente (solo si no había otro: dos réplicas no reinician dos veces) y reinicia. */
async function openIncident(deps: AlertDeps, r: Row, since: Date, now: Date): Promise<boolean> {
  const claimed = await deps.data.withSystem((tx) =>
    tx.execute(sql`
      INSERT INTO public.whatsapp_reception (channel_id, tenant_id, since, restarted_at)
      VALUES (${r.channel.id}::uuid, ${r.channel.tenantId}::uuid, ${since.toISOString()}::timestamptz,
              ${now.toISOString()}::timestamptz)
      ON CONFLICT (channel_id) DO UPDATE
         SET since = EXCLUDED.since, restarted_at = EXCLUDED.restarted_at, alerted_at = NULL
       WHERE whatsapp_reception.since IS NULL
      RETURNING channel_id`),
  )
  if ([...claimed].length === 0) return false
  try {
    const provider = deps.integrations.providers(toRuntime(deps, r.channel))
    if (!provider.restart) throw new Error('el proveedor no permite reiniciar')
    await provider.restart()
    await step(deps, r, 'ok', { event: 'restart', since: since.toISOString() })
  } catch (err) {
    // El incidente sigue: si no vuelven las confirmaciones, se avisa igual («sin éxito»).
    const error = err instanceof Error ? err.message.slice(0, 200) : String(err)
    await step(deps, r, 'error', { event: 'restart', error })
  }
  return true
}

async function closeIncident(deps: AlertDeps, r: Row, now: Date, notify: boolean) {
  const closed = await deps.data.withSystem(async (tx) => {
    const rows = await tx.execute(sql`
      UPDATE public.whatsapp_reception
         SET since = NULL, restarted_at = NULL, alerted_at = NULL
       WHERE channel_id = ${r.channel.id}::uuid AND since IS NOT NULL
      RETURNING channel_id`)
    const done = [...rows].length > 0
    if (done && r.alertedAt) await notifyPanel(tx, r)
    return done
  })
  if (!closed || !r.since) return false
  await step(deps, r, 'ok', { event: notify ? 'recovered' : 'closed' })
  if (notify && r.alertedAt) {
    await deliverAlert(
      deps,
      r.channel.tenantId,
      receptionRecoveredMessage({
        line: lineLabel(r.numberName, r.numberPhone),
        since: r.since,
        now,
        timezone: tzOf(r.settings),
        link: inboxLink(deps.env.PUBLIC_APP_URL),
      }),
      'reception_recovered',
    )
  }
  return true
}

async function alertLost(deps: AlertDeps, r: Row, now: Date): Promise<boolean> {
  const claimed = await deps.data.withSystem(async (tx) => {
    const rows = await tx.execute(sql`
      UPDATE public.whatsapp_reception SET alerted_at = ${now.toISOString()}::timestamptz
       WHERE channel_id = ${r.channel.id}::uuid AND since IS NOT NULL AND alerted_at IS NULL
      RETURNING channel_id`)
    const done = [...rows].length > 0
    if (done) await notifyPanel(tx, r)
    return done
  })
  if (!claimed || !r.since) return false
  await step(deps, r, 'error', { event: 'reception_lost', since: r.since.toISOString() })
  await deliverAlert(
    deps,
    r.channel.tenantId,
    receptionLostMessage({
      line: lineLabel(r.numberName, r.numberPhone),
      since: r.since,
      now,
      timezone: tzOf(r.settings),
      link: settingsLink(deps.env.PUBLIC_APP_URL),
    }),
    'reception_lost',
  )
  return true
}

async function remark(deps: AlertDeps, r: Row, now: Date) {
  await deps.data.withSystem(async (tx) => {
    await tx.execute(sql`
      UPDATE public.whatsapp_reception SET alerted_at = ${now.toISOString()}::timestamptz
       WHERE channel_id = ${r.channel.id}::uuid AND since IS NOT NULL`)
    await notifyPanel(tx, r)
  })
  await step(deps, r, 'error', { event: 'still_lost_after_relink' })
}

async function checkOne(deps: AlertDeps, r: Row, now: Date, sum: WatchSummary) {
  const cfg = readSettings(r.settings).whatsapp_reception
  if (!cfg.enabled) {
    if (r.since) await closeIncident(deps, r, now, false)
    return
  }
  sum.checked++
  if (!r.since || !r.restartedAt) {
    const first = await firstUnconfirmed(deps, r, now, cfg.threshold_minutes)
    if (first && (await openIncident(deps, r, first, now))) sum.restarted++
    return
  }
  if (r.lastEvent && r.lastEvent > r.restartedAt) {
    if (await closeIncident(deps, r, now, true)) sum.recovered++
    return
  }
  const base = Math.max(ms(r.restartedAt), ms(r.channel.connectedAt))
  if (now.getTime() - base < cfg.restart_wait_minutes * 60_000) return
  if (!r.alertedAt) {
    if (await alertLost(deps, r, now)) sum.alerted++
  } else if (ms(r.channel.connectedAt) > ms(r.alertedAt)) {
    // Se volvió a vincular y tampoco recibe: vuelve a verse «Sin recepción», sin otro aviso.
    await remark(deps, r, now)
  }
}

/** Revisa todas las vías por QR conectadas. Una vía que falla no frena a las demás. */
export async function watchReception(deps: AlertDeps, now: Date): Promise<WatchSummary> {
  const sum: WatchSummary = { checked: 0, restarted: 0, alerted: 0, recovered: 0 }
  for (const r of await candidates(deps)) {
    try {
      await checkOne(deps, r, now, sum)
    } catch (err) {
      deps.logger.warn(
        { err: err instanceof Error ? err.message : String(err), channelId: r.channel.id },
        'vigilancia de recepción: no se pudo revisar la vía',
      )
    }
  }
  return sum
}

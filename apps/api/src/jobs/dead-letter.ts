import type { AiAlertDeliveryStatus } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import { tenants } from '../db/schema'
import { errorMessage } from '../integrations/http'
import {
  type AlertDeps,
  activeTargets,
  alertChannel,
  alertWindowMinutes,
  platformTargets,
  sendToTarget,
  type TargetRow,
} from '../modules/ai-alerts/deliver'
import { type AlertMessage, asEmail } from '../modules/ai-alerts/messages'
import { logStep } from '../modules/messaging/store'

/*
 * COLA MUERTA. Un trabajo que agotó sus reintentos ya no se pierde en silencio:
 *  - outbox (`outbox_events.dead_at`, tras JOB_OUTBOX_MAX_ATTEMPTS),
 *  - pg-boss (el último intento de un trabajo con `retryLimit`),
 *  - cola de reenvíos (`pending_messages` en `dead`).
 * Cada uno deja un registro en el MONITOR del panel (paso `dead_letter`, de la inmobiliaria si el
 * trabajo es suyo) con una descripción en español y SIN el error técnico (no se filtran detalles
 * internos a la inmobiliaria), y avisa:
 *  - a la PLATAFORMA (destinos con el tema `infra`): tipo, inmobiliaria y el error recortado;
 *  - a la INMOBILIARIA (destinos con el tema `attention`) solo si le afecta (`TENANT_NOTICE`: un
 *    mensaje al cliente que no salió, avisos de citas, una importación…), con un texto genérico.
 * Sin tormentas: el mismo tipo avisa como máximo una vez por ventana (la de los avisos de la IA,
 * `platform_ai_alerts.window_minutes`); lo demás queda en el monitor. Nunca lanza.
 */

export type DeadLetterSource = 'outbox' | 'job' | 'retry_queue'

export interface DeadLetter {
  source: DeadLetterSource
  /** Tipo de evento del outbox, nombre del trabajo o `pending_message:<tipo>`. */
  kind: string
  tenantId: string | null
  error: string
  /** Id del evento/trabajo/mensaje (solo para la plataforma). */
  ref?: string | null
}

/** Qué no se completó, contado para el equipo de la inmobiliaria (sin detalles técnicos). */
const LABELS: Readonly<Record<string, string>> = {
  'message.outbound_requested': 'Enviar una respuesta del equipo al cliente',
  'appointment.created': 'Avisar una cita nueva',
  'appointment.confirmed': 'Avisar una cita confirmada',
  'appointment.cancelled': 'Avisar una cita cancelada',
  'appointment.rescheduled': 'Avisar una cita reprogramada',
  'appointment.client_declined': 'Avisar que el cliente no puede asistir',
  'appointment.client_confirmed': 'Avisar que el cliente confirmó la visita',
  'appointment.escalated': 'Escalar una cita',
  'availability.inquiry_requested': 'Consultar la disponibilidad al asesor',
  'escalation.created': 'Avisar una escalación nueva',
  'escalation.assigned': 'Avisar una escalación asignada',
  'escalation.resolved': 'Devolverle el chat al Empleado IA tras resolver una escalación',
  'document.uploaded': 'Procesar un documento de Conocimiento',
  'property.deactivated': 'Avisar que una propiedad dejó de estar disponible',
  'import.requested': 'Procesar una importación',
  'import.batch_committed': 'Terminar una importación',
  'data-import': 'Procesar una importación',
  'external_sync.requested': 'Sincronizar con Wasi o Notion',
  'external-sync': 'Sincronizar con Wasi o Notion',
  'whatsapp-inbound': 'Recibir un mensaje de un cliente',
  'whatsapp-reply': 'Responder a un cliente',
  'pending_message:send_whatsapp': 'Reenviar un mensaje al cliente',
  'pending_message:both': 'Reenviar un mensaje al cliente',
  'pending_message:log_conversation': 'Guardar un mensaje en la conversación',
}

/** Lo que la inmobiliaria debe saber para actuar (el resto solo lo ve la plataforma). */
const TENANT_NOTICE: ReadonlySet<string> = new Set([
  'message.outbound_requested',
  'appointment.created',
  'appointment.confirmed',
  'appointment.cancelled',
  'appointment.rescheduled',
  'appointment.client_declined',
  'appointment.client_confirmed',
  'appointment.escalated',
  'availability.inquiry_requested',
  'escalation.created',
  'escalation.assigned',
  'import.requested',
  'data-import',
  'pending_message:send_whatsapp',
  'pending_message:both',
])

export const deadLetterLabel = (kind: string) => LABELS[kind] ?? 'Una tarea en segundo plano'

const ERROR_MAX = 300

function platformMessage(d: DeadLetter, tenantName: string | null, link: string): AlertMessage {
  return asEmail(
    `Trabajo en cola muerta: ${d.kind}`,
    [
      `🧯 Un trabajo agotó sus reintentos y quedó en la cola muerta (${d.source}).`,
      `Tipo: ${d.kind} · ${deadLetterLabel(d.kind)}`,
      `Inmobiliaria: ${tenantName ?? 'plataforma'}${d.ref ? ` · id ${d.ref}` : ''}`,
      `Error: ${d.error.replace(/\s+/g, ' ').slice(0, ERROR_MAX)}`,
    ],
    link,
    'Abrir el monitor',
    'Aviso automático de la plataforma (solo destinos de la plataforma).',
  )
}

function tenantMessage(d: DeadLetter, link: string): AlertMessage {
  return asEmail(
    'Una tarea no se pudo completar',
    [
      `⚠️ No se pudo completar: ${deadLetterLabel(d.kind)}.`,
      'Se reintentó varias veces sin éxito. El equipo técnico ya fue avisado; revisa el monitor y, si afecta a un cliente, contáctalo directamente.',
    ],
    link,
    'Abrir el monitor',
    'Aviso automático de la plataforma.',
  )
}

/** ¿Ya se avisó este tipo (de esta inmobiliaria, si aplica) dentro de la ventana? */
async function alertedRecently(
  deps: AlertDeps,
  d: DeadLetter,
  flag: 'platformAlerted' | 'tenantAlerted',
  minutes: number,
): Promise<boolean> {
  const tenant = d.tenantId ? sql`tenant_id = ${d.tenantId}::uuid` : sql`tenant_id is null`
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx.execute<{ n: number }>(sql`
        select count(*)::int as n from public.monitor_process_logs
         where step = 'dead_letter' and ${flag === 'tenantAlerted' ? tenant : sql`true`}
           and details ->> 'kind' = ${d.kind}
           and details ->> ${flag} = 'true'
           and logged_at > now() - make_interval(mins => ${minutes}::int)`),
    { readOnly: true },
  )
  return (row?.n ?? 0) > 0
}

async function sendAll(
  deps: AlertDeps,
  targets: TargetRow[],
  msg: AlertMessage,
  via: string | null,
): Promise<number> {
  if (targets.length === 0) return 0
  const channel = targets.some((t) => t.kind !== 'email')
    ? await alertChannel(deps, via).catch(() => null)
    : null
  let sent = 0
  for (const t of targets) {
    const status: AiAlertDeliveryStatus = await sendToTarget(deps, t, msg, channel)
    if (status === 'sent') sent++
  }
  return sent
}

/** Registra la cola muerta y avisa a quien corresponda. Nunca lanza. */
export async function reportDeadLetter(deps: AlertDeps, d: DeadLetter): Promise<void> {
  try {
    deps.logger.error(
      { source: d.source, kind: d.kind, tenantId: d.tenantId, ref: d.ref, error: d.error },
      'trabajo en cola muerta',
    )
    const minutes = await alertWindowMinutes(deps)
    const link = `${deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')}/monitor`
    let platformAlerted = false
    if (!(await alertedRecently(deps, d, 'platformAlerted', minutes))) {
      const [t] = d.tenantId
        ? await deps.data.withSystem(
            (tx) =>
              tx
                .select({ name: tenants.name })
                .from(tenants)
                .where(sql`${tenants.id} = ${d.tenantId}`),
            { readOnly: true },
          )
        : []
      const targets = await platformTargets(deps, 'infra').catch(() => [])
      platformAlerted =
        (await sendAll(deps, targets, platformMessage(d, t?.name ?? null, link), d.tenantId)) > 0
    }
    let tenantAlerted = false
    if (
      d.tenantId &&
      TENANT_NOTICE.has(d.kind) &&
      !(await alertedRecently(deps, d, 'tenantAlerted', minutes))
    ) {
      const targets = await activeTargets(deps, d.tenantId, 'attention').catch(() => [])
      tenantAlerted =
        (await sendAll(
          deps,
          targets.filter((t) => t.tenantId !== null),
          tenantMessage(d, link),
          d.tenantId,
        )) > 0
    }
    await logStep(deps, {
      tenantId: d.tenantId,
      step: 'dead_letter',
      status: 'error',
      // Sin el error técnico: la inmobiliaria ve QUÉ no se completó, no por qué por dentro.
      details: {
        source: d.source,
        kind: d.kind,
        label: deadLetterLabel(d.kind),
        platformAlerted,
        tenantAlerted,
      },
    })
  } catch (err) {
    deps.logger.warn({ err: errorMessage(err), kind: d.kind }, 'no se pudo reportar la cola muerta')
  }
}

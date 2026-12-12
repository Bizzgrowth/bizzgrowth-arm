import { CHANNEL_TYPE_LABELS, type ChannelType } from '@inmobiliaria/contracts'
import { and, eq, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { tenants, whatsappChannels, whatsappNumbers } from '../../../db/schema'
import { publishEvent } from '../../../realtime/hub'
import { type AlertDeps, deliverAlert } from '../../ai-alerts/deliver'
import { type AlertMessage, asEmail } from '../../ai-alerts/messages'
import { logStep } from '../../messaging/store'
import { readSettings } from '../../settings/mappers'
import { clockLabel, lineLabel, settingsLink } from '../reception/messages'

/*
 * Vigilancia de CAÍDAS de los canales (WhatsApp por QR o API oficial, Instagram,
 * Messenger), en el mismo trabajo de cada 2 min que la vigilancia de recepción.
 *
 * Una vía que estaba conectada y pasó a desconectada o con error sin que nadie la desconectara
 * desde el panel queda marcada (`down_since`, `applyStatus`). Si sigue caída pasados
 * `CHANNEL_DOWN_GRACE_MINUTES` (un parpadeo de la sesión no avisa), se avisa UNA vez a los destinos
 * de los avisos (los de la inmobiliaria y la plataforma, como la recepción), queda en el monitor
 * (`channel_watch`) y el panel muestra el aviso (banner + tarjeta, por `whatsapp.status`). Cuando
 * vuelve a conectarse, un aviso de reconexión (solo si el de la caída salió) y se cierra. Ningún
 * aviso se repite mientras siga caída (ni si parpadea: la caída sigue abierta hasta reconectar y
 * avisar la reconexión). Desconectarla a mano no es caída (sin aviso).
 * El «reclamo» de cada aviso es un UPDATE condicionado (dos réplicas no avisan dos veces).
 */

export const CHANNEL_DOWN_GRACE_MINUTES = 3

const OUTRO = 'Aviso automático de la vigilancia de canales. A los clientes no se les envió nada.'

export interface DownWatchSummary {
  down: number
  recovered: number
}

type Row = {
  id: string
  tenantId: string
  channelType: string
  name: string
  phoneNumber: string | null
  accountHandle: string | null
  downSince: Date | null
  numberName: string | null
  numberPhone: string | null
  settings: unknown
}

const label = (r: Row) => {
  const kind = CHANNEL_TYPE_LABELS[(r.channelType as ChannelType) ?? 'whatsapp'] ?? 'WhatsApp'
  if (r.numberName) return `${kind} ${lineLabel(r.numberName, r.numberPhone)}`
  return `${kind} ${r.accountHandle ?? r.phoneNumber ?? r.name}`
}

export function channelDownMessage(a: {
  line: string
  since: Date
  now: Date
  timezone: string
  link: string
}): AlertMessage {
  return asEmail(
    `Se desconectó ${a.line}`,
    [
      `⚠️ Se desconectó ${a.line} (desde las ${clockLabel(a.since, a.now, a.timezone)}).`,
      'Mientras siga así no llegan ni salen mensajes por ese canal y el Empleado IA no puede responder por él.',
      'Solución: vuelve a conectarlo en Conectores › Canales.',
    ],
    a.link,
    'Abrir Conectores › Canales',
    OUTRO,
  )
}

export function channelUpMessage(a: { line: string; now: Date; timezone: string; link: string }) {
  return asEmail(
    `${a.line} volvió a conectarse`,
    [
      `✅ ${a.line} volvió a conectarse (${clockLabel(a.now, a.now, a.timezone)}).`,
      'Revisa la Bandeja: lo que llegó mientras estuvo caído puede no haberse recibido.',
    ],
    a.link,
    'Abrir Conectores › Canales',
    OUTRO,
  )
}

const select = {
  id: whatsappChannels.id,
  tenantId: whatsappChannels.tenantId,
  channelType: whatsappChannels.channelType,
  name: whatsappChannels.name,
  phoneNumber: whatsappChannels.phoneNumber,
  accountHandle: whatsappChannels.accountHandle,
  downSince: whatsappChannels.downSince,
  numberName: whatsappNumbers.name,
  numberPhone: whatsappNumbers.phoneE164,
  settings: tenants.settings,
}

async function candidates(deps: AlertDeps, now: Date): Promise<{ down: Row[]; up: Row[] }> {
  const graceAt = new Date(now.getTime() - CHANNEL_DOWN_GRACE_MINUTES * 60_000)
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({
          ...select,
          status: whatsappChannels.status,
          alertedAt: whatsappChannels.downAlertedAt,
        })
        .from(whatsappChannels)
        .innerJoin(tenants, eq(tenants.id, whatsappChannels.tenantId))
        .leftJoin(whatsappNumbers, eq(whatsappNumbers.id, whatsappChannels.numberId))
        .where(
          and(
            isNull(whatsappNumbers.archivedAt),
            or(
              and(
                isNotNull(whatsappChannels.downSince),
                isNull(whatsappChannels.downAlertedAt),
                inArray(whatsappChannels.status, ['disconnected', 'error']),
                lte(whatsappChannels.downSince, graceAt),
              ),
              and(
                isNotNull(whatsappChannels.downAlertedAt),
                eq(whatsappChannels.status, 'connected'),
              ),
            ),
          ),
        ),
    { readOnly: true },
  )
  return {
    down: rows.filter((r) => r.status !== 'connected'),
    up: rows.filter((r) => r.status === 'connected'),
  }
}

/** Reclama el aviso (UPDATE condicionado) y avisa el cambio a los paneles abiertos. */
async function claim(deps: AlertDeps, r: Row, kind: 'down' | 'up', now: Date): Promise<boolean> {
  return deps.data.withSystem(async (tx) => {
    const done = await tx
      .update(whatsappChannels)
      .set({ downAlertedAt: kind === 'down' ? now : null })
      .where(
        and(
          eq(whatsappChannels.id, r.id),
          kind === 'down'
            ? and(isNull(whatsappChannels.downAlertedAt), isNotNull(whatsappChannels.downSince))
            : and(
                isNotNull(whatsappChannels.downAlertedAt),
                eq(whatsappChannels.status, 'connected'),
              ),
        ),
      )
      .returning({ status: whatsappChannels.status })
    const [row] = done
    if (row) {
      await publishEvent(tx, r.tenantId, 'whatsapp.status', {
        channelId: r.id,
        status: row.status as 'connected' | 'disconnected' | 'error',
        phoneNumber: r.phoneNumber ?? r.accountHandle,
      })
    }
    return Boolean(row)
  })
}

/** Una pasada de la vigilancia. Nunca lanza por un canal (sigue con los demás). */
export async function watchChannelDowns(deps: AlertDeps, now: Date): Promise<DownWatchSummary> {
  const out: DownWatchSummary = { down: 0, recovered: 0 }
  const { down, up } = await candidates(deps, now)
  const link = settingsLink(deps.env.PUBLIC_APP_URL)
  for (const r of down) {
    if (!(await claim(deps, r, 'down', now))) continue
    out.down++
    const since = r.downSince ?? now
    const timezone = readSettings(r.settings).timezone
    const sent = await deliverAlert(
      deps,
      r.tenantId,
      channelDownMessage({ line: label(r), since, now, timezone, link }),
      'channel_down',
    )
    await logStep(deps, {
      tenantId: r.tenantId,
      step: 'channel_watch',
      status: 'error',
      details: { event: 'down', channelId: r.id, since: since.toISOString(), sent: sent.sent },
    })
  }
  for (const r of up) {
    if (!(await claim(deps, r, 'up', now))) continue
    out.recovered++
    const timezone = readSettings(r.settings).timezone
    const sent = await deliverAlert(
      deps,
      r.tenantId,
      channelUpMessage({ line: label(r), now, timezone, link }),
      'channel_up',
    )
    await logStep(deps, {
      tenantId: r.tenantId,
      step: 'channel_watch',
      status: 'ok',
      details: { event: 'recovered', channelId: r.id, sent: sent.sent },
    })
  }
  return out
}

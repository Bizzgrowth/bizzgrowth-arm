import { and, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm'
import { appointments, leads, properties } from '../../db/schema'
import { formatWhen } from '../../integrations/whatsapp'
import { readPublishedAssistantConfig } from '../../modules/assistant/runtime'
import { notify } from '../../modules/messaging/notifier'
import { botCtx, leadContactLabel, staffRecipient, tenantInfo } from '../../modules/messaging/store'
import { HOUR, type JobDeps } from './shared'

// ---------------------------------------------------------------------------
// No-show (ASISTENTE-CONFIGURABLE.md §7.3): pasada la visita + `no_show_minutes` del nodo
// Recordatorios sin resultado, se pregunta UNA vez al asesor (sin asesor: al admin) "¿Se realizó
// la visita?" con el enlace a la cita (Realizada / No asistió). Aviso INTERNO: nunca al cliente.
// Reclamo atómico de `outcome_requested_at` (dos workers no preguntan dos veces). Solo citas de
// los últimos 7 días (no se pregunta por lo antiguo al activar la función).
// ---------------------------------------------------------------------------

const LOOKBACK = 7 * 24 * HOUR

export async function askVisitOutcome(deps: JobDeps): Promise<number> {
  const now = deps.integrations.clock.now()
  const tenants = await deps.data.withSystem((tx) =>
    tx
      .selectDistinct({ tenantId: appointments.tenantId })
      .from(appointments)
      .where(
        and(
          inArray(appointments.status, ['scheduled', 'confirmed']),
          isNull(appointments.outcomeRequestedAt),
          lt(appointments.scheduledAt, now),
          gt(appointments.scheduledAt, new Date(now.getTime() - LOOKBACK)),
        ),
      ),
  )
  let asked = 0
  for (const { tenantId } of tenants) asked += await tenantOutcomes(deps, tenantId, now)
  return asked
}

async function tenantOutcomes(deps: JobDeps, tenantId: string, now: Date): Promise<number> {
  const work = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const node = (await readPublishedAssistantConfig(tx, tenantId)).config.nodes.reminders
    if (!node.enabled) return null
    const info = await tenantInfo(tx, tenantId)
    const claimed = await tx
      .update(appointments)
      .set({ outcomeRequestedAt: now })
      .where(
        and(
          eq(appointments.tenantId, tenantId),
          inArray(appointments.status, ['scheduled', 'confirmed']),
          isNull(appointments.outcomeRequestedAt),
          gt(appointments.scheduledAt, new Date(now.getTime() - LOOKBACK)),
          sql`${appointments.scheduledAt} + make_interval(mins => ${appointments.durationMinutes} + ${node.no_show_minutes}) < ${now.toISOString()}::timestamptz`,
        ),
      )
      .returning({ id: appointments.id })
    const rows = []
    for (const { id } of claimed.slice(0, 50)) {
      const [row] = await tx
        .select({
          appt: appointments,
          lead: {
            name: leads.name,
            phone: leads.phone,
            channel: leads.channel,
            channelHandle: leads.channelHandle,
          },
          title: properties.title,
        })
        .from(appointments)
        .innerJoin(leads, eq(leads.id, appointments.leadId))
        .leftJoin(properties, eq(properties.id, appointments.propertyId))
        .where(eq(appointments.id, id))
      if (!row) continue
      const staff = await staffRecipient(tx, tenantId, row.appt.assignedTo, info?.settings)
      rows.push({ row, staff })
    }
    return { info, rows }
  })
  if (!work?.info) return 0
  const base = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
  let asked = 0
  for (const { row, staff } of work.rows) {
    if (!staff) continue
    const when = formatWhen(row.appt.scheduledAt, work.info.settings.timezone)
    const who = `${row.lead.name ?? 'el cliente'} (${leadContactLabel(row.lead)})`
    const r = await notify(deps, {
      tenantId,
      recipient: { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type },
      text: `📋 ¿Se realizó la visita de ${who} a *${row.title ?? 'la propiedad'}* del ${when}? Márcala como «Realizada» o «No asistió»: ${base}/appointments/${row.appt.id}`,
      related: { type: 'appointment', id: row.appt.id },
      emailSubject: `¿Se realizó la visita? ${row.lead.name ?? 'Cliente'} — ${when}`,
    })
    if (r.whatsapp || r.email) asked++
  }
  return asked
}

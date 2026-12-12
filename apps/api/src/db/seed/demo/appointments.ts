import type { LeadStatus } from '@inmobiliaria/contracts'
import { appointments } from '../../schema'
import type { SeedCtx } from '../context'
import type { DemoLead } from './leads'
import { createRng, type Rng } from './rng'

const DAY = 86_400_000
const HOUR = 3_600_000

type ApptStatus =
  | 'scheduled'
  | 'confirmed'
  | 'completed'
  | 'cancelled'
  | 'no_show'
  | 'pending_approval'

/** Probabilidad de que un lead del estado tenga una visita agendada. */
const APPT_CHANCE: Record<LeadStatus, number> = {
  new: 0.04,
  qualified: 0.18,
  contacted: 0.3,
  interested: 0.7,
  negotiating: 0.95,
  won: 1,
  lost: 0.3,
}

/** Lleva una fecha a horario de oficina de Colombia (9–17 h, UTC-5) y salta los domingos. */
function businessHour(rng: Rng, ts: number): number {
  let day = Math.floor(ts / DAY) * DAY
  if (new Date(day).getUTCDay() === 0) day += DAY
  return day + (14 + rng.int(0, 8)) * HOUR
}

const BOGOTA_OFFSET = 5 * HOUR

/**
 * Hora de la cita "de hoy": la siguiente hora en punto, al menos 1 h después de sembrar,
 * dentro del horario de oficina de Colombia (9–17 h). Antes era `base + 3 h`, que sembrando de
 * noche dejaba visitas a las 3:36 a. m. en el dashboard. Si ya no cabe hoy, no hay cita de hoy.
 */
export function todaySlot(base: number): number | null {
  const local = base - BOGOTA_OFFSET
  const dayStart = Math.floor(local / DAY) * DAY
  const hour = Math.max(9, Math.ceil((local - dayStart) / HOUR) + 1)
  if (hour > 17) return null
  return dayStart + hour * HOUR + BOGOTA_OFFSET
}

function pastStatus(rng: Rng, lead: DemoLead['status']): ApptStatus {
  if (lead === 'won' || lead === 'negotiating') {
    return rng.weighted<ApptStatus>([
      ['completed', 90],
      ['no_show', 4],
      ['cancelled', 6],
    ])
  }
  if (lead === 'lost') {
    return rng.weighted<ApptStatus>([
      ['completed', 25],
      ['no_show', 35],
      ['cancelled', 40],
    ])
  }
  return rng.weighted<ApptStatus>([
    ['completed', 55],
    ['no_show', 20],
    ['cancelled', 25],
  ])
}

const futureStatus = (rng: Rng): ApptStatus =>
  rng.weighted<ApptStatus>([
    ['scheduled', 45],
    ['confirmed', 35],
    ['pending_approval', 20],
  ])

/** Citas pasadas (de los leads según su estado) y una agenda futura repartida en 4 semanas. */
export async function seedDemoAppointments(
  ctx: SeedCtx,
  plan: DemoLead[],
  refs: { agentId: string; propertyIds: string[] },
) {
  const { tx, tenantId, base, id, t } = ctx
  const rng = createRng(`${t.key}:appointments`)
  const rows: (typeof appointments.$inferInsert)[] = []

  const push = (key: string, lead: DemoLead, scheduled: number, status: ApptStatus, r: Rng) => {
    const past = scheduled <= base
    const created = Math.max(
      lead.createdAt.getTime(),
      Math.min(
        base - HOUR,
        lead.createdAt.getTime() + (scheduled - lead.createdAt.getTime()) * 0.3,
      ),
    )
    const soon = !past && scheduled - base < DAY
    rows.push({
      id: id(`demo:appointment:${key}`),
      tenantId,
      leadId: lead.id,
      propertyId: refs.propertyIds[lead.propertyIndex] ?? null,
      scheduledAt: new Date(scheduled),
      durationMinutes: r.pick([45, 60, 60, 90]),
      status,
      assignedTo: lead.assignedTo ?? refs.agentId,
      notes: `Visita a ${t.properties[lead.propertyIndex]?.title ?? 'la propiedad'}`,
      approvalToken: status === 'pending_approval' ? id(`demo:appointment:${key}:token`) : null,
      ownerNotifiedAt: status === 'pending_approval' ? new Date(created) : null,
      reminder24hSent: past || soon,
      reminder1hSent: past,
      createdAt: new Date(created),
      updatedAt: new Date(Math.min(base, Math.max(created, past ? scheduled : created))),
    })
  }

  for (const lead of plan) {
    // Azar propio por lead: el resultado no depende de cuántos leads se evaluaron antes.
    const r = createRng(`${t.key}:appointment:${lead.index}`)
    if (!r.chance(APPT_CHANCE[lead.status])) continue
    const when = businessHour(r, lead.createdAt.getTime() + r.int(1, 6) * DAY)
    // Un lead ya cerrado no deja visitas futuras.
    if (when > base && (lead.status === 'won' || lead.status === 'lost')) continue
    push(
      `lead:${lead.index}`,
      lead,
      when,
      when > base ? futureStatus(r) : pastStatus(r, lead.status),
      r,
    )
  }

  // Agenda de las próximas 4 semanas (leads abiertos de más de 5 días) y una cita para hoy.
  const open = plan.filter(
    (l) => !['won', 'lost', 'new'].includes(l.status) && base - l.createdAt.getTime() > 5 * DAY,
  )
  for (let k = 0; k < 12 && open.length > 0; k++) {
    const r = createRng(`${t.key}:agenda:${k}`)
    const lead = r.pick(open)
    push(
      `agenda:${k}`,
      lead,
      businessHour(r, base + (1 + k * 2.2 + r.next()) * DAY),
      futureStatus(r),
      r,
    )
  }
  const today = open[0]
  const slot = todaySlot(base)
  if (today && slot !== null) push('today', today, slot, 'confirmed', rng)

  for (let i = 0; i < rows.length; i += 50) {
    await tx
      .insert(appointments)
      .values(rows.slice(i, i + 50))
      .onConflictDoNothing()
  }
}

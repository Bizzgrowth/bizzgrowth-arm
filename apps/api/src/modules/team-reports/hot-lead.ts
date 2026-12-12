import type { TeamHotLead } from '@inmobiliaria/contracts'
import { sql } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import type { Tx } from '../../db/client'
import { VERIFIED_LEAD_SQL } from '../leads/review-sql'
import { notify } from '../messaging/notifier'
import { botCtx, logStep, staffRecipient, tenantInfo } from '../messaging/store'
import { claimHotLead, deliverToTargets, selectedTargets } from './delivery'
import { tenantsWith } from './enabled-tenants'
import { hotLeadText, hotSignals, isHot, type LeadActivity, wantsLabel } from './hot-lead-text'

/*
 * Alerta de cliente caliente (trabajo `team-reports`, cada 5 min). Candidatos: leads con
 * actividad reciente (escribió, la IA marcó una señal o se creó una cita en los últimos
 * `CANDIDATE_MINUTES`). Para cada uno se miden las señales en la ventana configurada y, si cumple
 * el umbral, se avisa al ASESOR ASIGNADO (aviso personal) o, sin asesor, a los destinos elegidos
 * (o, sin elegir, a los del tema «atención» o al administrador). La misma alerta del mismo lead no
 * se repite en 24 h (`claimHotLead`). Sin IA: solo datos estructurados.
 */

type Deps = Pick<AppDeps, 'data' | 'email' | 'integrations' | 'logger' | 'cipher' | 'env'>

/** Actividad reciente que hace a un lead candidato (holgura para un trabajo atrasado). */
export const CANDIDATE_MINUTES = 30

export interface HotCandidate extends LeadActivity {
  leadId: string
  name: string | null
  phone: string | null
  assignedTo: string | null
  preferences: unknown
  conversationId: string | null
}

interface Row extends Record<string, unknown> {
  lead_id: string
  name: string | null
  phone: string | null
  assigned_to: string | null
  preferences: unknown
  conversation_id: string | null
  visit: boolean
  financing: boolean
  active_days: number
  properties: number
}

/** Candidatos y su actividad en la ventana (transacción RLS de la inmobiliaria). */
export async function hotCandidates(
  tx: Tx,
  p: { now: Date; windowDays: number; timeZone: string },
): Promise<HotCandidate[]> {
  const now = sql`${p.now.toISOString()}::timestamptz`
  const recent = sql`${now} - make_interval(mins => ${CANDIDATE_MINUTES})`
  const win = sql`${now} - make_interval(days => ${p.windowDays})`
  const rows = await tx.execute<Row>(sql`
    with cand as (
      select c.lead_id from public.conversations c
        where c.group_id is null and c.lead_id is not null and c.last_inbound_at >= ${recent}
      union
      select s.lead_id from public.lead_signals s where s.created_at >= ${recent}
      union
      select a.lead_id from public.appointments a
        where a.created_at >= ${recent} and a.status <> 'cancelled'
    )
    select l.id as lead_id, l.name, l.phone, l.assigned_to, l.preferences,
      (select c.id from public.conversations c where c.lead_id = l.id
        order by c.last_message_at desc nulls last limit 1) as conversation_id,
      (exists (select 1 from public.lead_signals s
                where s.lead_id = l.id and s.signal = 'visit_request' and s.created_at >= ${win})
        or exists (select 1 from public.appointments a
                where a.lead_id = l.id and a.created_at >= ${win} and a.status <> 'cancelled')) as visit,
      exists (select 1 from public.lead_signals s
                where s.lead_id = l.id and s.signal = 'financing' and s.created_at >= ${win}) as financing,
      (select count(distinct (m.created_at at time zone ${p.timeZone}::text)::date)::int
        from public.messages m join public.conversations c on c.id = m.conversation_id
        where c.lead_id = l.id and m.role = 'user' and m.created_at >= ${win}) as active_days,
      (select count(distinct v.property_id)::int from public.lead_property_views v
        where v.lead_id = l.id and v.viewed_at >= ${win}) as properties
    from public.leads l
    join cand on cand.lead_id = l.id
    where l.id in (select id from public.leads where ${VERIFIED_LEAD_SQL})
      and l.status not in ('won', 'lost')
    order by l.id
  `)
  return [...rows].map((r) => ({
    leadId: r.lead_id,
    name: r.name,
    phone: r.phone,
    assignedTo: r.assigned_to,
    preferences: r.preferences,
    conversationId: r.conversation_id,
    visit: Boolean(r.visit),
    financing: Boolean(r.financing),
    activeDays: Number(r.active_days ?? 0),
    properties: Number(r.properties ?? 0),
  }))
}

/** Envía la alerta de UN lead (ya reclamado). true = llegó a alguien. */
async function deliverHot(
  deps: Deps,
  tenantId: string,
  cfg: TeamHotLead,
  c: HotCandidate,
  text: (unassigned: boolean) => string,
): Promise<boolean> {
  const staff = await deps.data.withTenant(botCtx(tenantId), async (tx) => {
    const info = await tenantInfo(tx, tenantId)
    return staffRecipient(tx, tenantId, c.assignedTo, info?.settings)
  })
  const subject = `Cliente caliente: ${c.name ?? 'cliente'}`
  // Asesor asignado y activo: aviso PERSONAL (no va al grupo).
  if (c.assignedTo && staff?.userId === c.assignedTo) {
    const r = await notify(deps, {
      tenantId,
      recipient: { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type },
      text: text(false),
      personal: true,
      logName: 'hot_lead',
      emailSubject: subject,
    })
    return r.whatsapp || r.email
  }
  const targets = await selectedTargets(deps, tenantId, cfg.targetIds)
  if (targets.length) {
    const counts = await deliverToTargets(deps, tenantId, targets, { text: text(true), subject })
    return counts.sent > 0
  }
  if (!staff) return false
  // Sin destinos elegidos: los del tema «atención» (grupo del equipo) o el administrador.
  const r = await notify(deps, {
    tenantId,
    recipient: { phone: staff.phone, name: staff.name, email: staff.email, type: staff.type },
    text: text(true),
    logName: 'hot_lead',
    emailSubject: subject,
  })
  return r.whatsapp || r.email
}

/** Revisa los candidatos de cada inmobiliaria con la alerta encendida. Devuelve cuántas salieron. */
export async function alertHotLeads(deps: Deps, now: Date): Promise<number> {
  let sent = 0
  const base = deps.env.PUBLIC_APP_URL.replace(/\/+$/, '')
  for (const t of await tenantsWith(deps, 'hotLead')) {
    const cfg = t.settings.hotLead
    try {
      const candidates = await deps.data.withTenant(
        botCtx(t.tenantId),
        (tx) => hotCandidates(tx, { now, windowDays: cfg.windowDays, timeZone: t.timeZone }),
        { readOnly: true },
      )
      for (const c of candidates) {
        const signals = hotSignals(c, cfg)
        if (!isHot(signals, cfg)) continue
        if (!(await claimHotLead(deps, t.tenantId, c.leadId, now, { signals }))) continue
        const text = (unassigned: boolean) =>
          hotLeadText({
            name: c.name?.trim() || 'Cliente sin nombre',
            signals,
            activity: c,
            windowDays: cfg.windowDays,
            wants: wantsLabel(c.preferences),
            phone: c.phone,
            chatUrl: c.conversationId ? `${base}/bandeja?c=${c.conversationId}` : null,
            unassigned,
          })
        const ok = await deliverHot(deps, t.tenantId, cfg, c, text)
        await logStep(deps, {
          tenantId: t.tenantId,
          step: 'team_report',
          status: ok ? 'ok' : 'error',
          leadId: c.leadId,
          details: { kind: 'hot_lead', signals },
        })
        if (ok) sent++
      }
    } catch (err) {
      deps.logger.error({ err, tenantId: t.tenantId }, 'alerta de cliente caliente: falló')
    }
  }
  return sent
}

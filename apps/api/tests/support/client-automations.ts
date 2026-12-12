import type { AiAutomationsClient } from '../../src/integrations/ai/automations'
import type { TestApp } from '../../src/integrations/testing'

/*
 * Ayudantes de las pruebas de automatizaciones hacia clientes: clientes con su chat y
 * mensajes en fechas controladas, y un doble de `/automations/*` que registra lo que se le pidió.
 */

const DAY = 86_400_000
let seq = 0

export function nextPhone(prefix = '+5730077'): string {
  seq++
  return `${prefix}${String(seq).padStart(5, '0')}`
}

/** Lead con su chat y un historial: `msgs` = [rol, texto, días atrás desde `now`]. */
export async function chatWith(
  t: TestApp,
  tenantId: string,
  now: Date,
  msgs: ['user' | 'assistant', string, number][],
  opts: { phone?: string; name?: string } = {},
) {
  const phone = opts.phone ?? nextPhone()
  const [lead] = await t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, name_source, status)
    values (${tenantId}, ${phone}, ${opts.name ?? 'Sofía'}, 'client', 'interested') returning id`
  const leadId = lead?.id ?? ''
  const [conv] = await t.admin<{ id: string }[]>`
    insert into public.conversations (tenant_id, lead_id, last_inbound_at)
    values (${tenantId}, ${leadId}, ${new Date(now.getTime() - 4 * DAY).toISOString()}) returning id`
  const conversationId = conv?.id ?? ''
  let i = 0
  for (const [role, content, daysAgo] of msgs) {
    i++
    const at = new Date(now.getTime() - daysAgo * DAY + i * 1000).toISOString()
    await t.admin`insert into public.messages (tenant_id, conversation_id, role, content, created_at)
      values (${tenantId}, ${conversationId}, ${role}, ${content}, ${at})`
  }
  return { leadId, conversationId, phone }
}

/** Historial «con intención» que queda frío hace `days` días. */
export const coldHistory = (days: number): ['user' | 'assistant', string, number][] => [
  ['user', 'Hola, busco apartamento en arriendo en Chapinero', days + 0.2],
  ['assistant', '¡Hola! ¿Cuántas habitaciones necesitas?', days + 0.19],
  ['user', 'Dos habitaciones, hasta 3 millones', days + 0.1],
  ['assistant', 'Perfecto, ¿te gustaría agendar una visita esta semana?', days],
]

export function fakeAutomationsAi() {
  const followups: Parameters<AiAutomationsClient['followup']>[0][] = []
  const surveys: Parameters<AiAutomationsClient['surveyReply']>[0][] = []
  const state = {
    followup: {
      send: true,
      text: '¡Hola Sofía! Salió un apartamento en Chapinero que encaja. ¿Te lo muestro?',
    } as { send: boolean; text: string } | Error,
    survey: { is_answer: true, rating: 5, comment: 'Muy amable' } as
      | { is_answer: boolean; rating: number | null; comment: string | null }
      | Error,
  }
  const client: AiAutomationsClient = {
    async followup(req) {
      followups.push(req)
      if (state.followup instanceof Error) throw state.followup
      return { ...state.followup, reason: 'prueba', property_id: null, usage: null }
    },
    async surveyReply(req) {
      surveys.push(req)
      if (state.survey instanceof Error) throw state.survey
      return { ...state.survey, usage: null }
    },
  }
  return { client, followups, surveys, state }
}

export async function enableAutomation(
  t: TestApp,
  tenantId: string,
  type: 'cold_followup' | 'visit_survey',
  config: Record<string, unknown>,
) {
  await t.admin`insert into public.tenant_automations (tenant_id, type, enabled, config)
    values (${tenantId}, ${type}, true, ${t.admin.json(config as never)})
    on conflict (tenant_id, type) do update set enabled = true, config = excluded.config`
}

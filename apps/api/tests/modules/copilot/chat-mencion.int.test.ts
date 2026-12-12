import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { addMember, type CopilotBench, copilotBench, LAURA, LINE_A } from '../../support/copilot'
import { LINKED, resetBench, said } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * (P16) «dile a Laura Martínez que…» cuando Laura está en el CRM pero nunca escribió: se
 * propone abrirle un chat nuevo (el «Nuevo chat» de la Bandeja) y solo con SÍ; (5) la mención
 * escrita «@<número>» sin `mentionedJid` también le habla a la línea en un grupo.
 */

let b: CopilotBench
let laura = ''
const LAURA_PHONE = '+573011234567'
// Martes hábil a media mañana (franja de la Ley 2300).
const WEEKDAY_MORNING = new Date('2027-01-12T10:00:00-05:00')
const lRef = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Admin', phone: LINKED, canEdit: true, userId: b.A.userId })
  const [l] = await b.t.admin<{ id: string }[]>`
    insert into public.leads (tenant_id, phone, name, status)
    values (${b.A.tenantId}, ${LAURA_PHONE}, 'Laura Martínez', 'interested') returning id`
  laura = l?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.set(WEEKDAY_MORNING)
})

const ask = (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'send_message',
      params: {
        lead: lRef(req, 'Laura Martínez'),
        text: 'Hola Laura, tu visita sigue en pie. Por favor lleva la cédula.',
      },
    },
  ],
})

async function conversationsOfLaura() {
  return b.t.admin<{ id: string; taken_by: string | null }[]>`
    select id, taken_by from public.conversations where lead_id = ${laura}`
}

describe('P16: cliente sin chat', () => {
  it('propone abrirle un chat nuevo; sin SÍ no se crea nada; con SÍ, el «Nuevo chat» de la Bandeja', async () => {
    b.copilot.reply = ask
    await b.receive(
      b.mention(b.A, 'dile a Laura Martínez que su visita sigue en pie', { phone: LINKED }),
    )
    expect(said(b)).toContain('*Laura Martínez* todavía no tiene chat con la línea')
    expect(said(b)).toContain('«Hola Laura, tu visita sigue en pie. Por favor lleva la cédula.»')
    expect(await conversationsOfLaura()).toEqual([])
    await b.yes(b.A, { phone: LINKED })
    expect(said(b)).toContain('Le abrí un chat nuevo a Laura Martínez')
    const convs = await conversationsOfLaura()
    expect(convs).toHaveLength(1)
    expect(convs[0]?.taken_by).toBe(b.A.userId)
    const [msg] = await b.t.admin<{ content: string }[]>`
      select content from public.messages where conversation_id = ${convs[0]?.id ?? ''}`
    expect(msg?.content).toContain('lleva la cédula')
  })

  it('sin usuario del equipo vinculado no lo abre y explica por qué', async () => {
    await b.t.admin`delete from public.messages where conversation_id in (
      select id from public.conversations where lead_id = ${laura})`
    await b.t.admin`delete from public.conversations where lead_id = ${laura}`
    b.copilot.reply = ask
    await b.receive(b.mention(b.A, 'dile a Laura Martínez que su visita sigue en pie'))
    expect(said(b)).toContain('todavía no tiene chat con la línea')
    expect(said(b)).toContain('vincular tu WhatsApp')
    const [n] = await b.t.admin<{ n: number }[]>`
      select count(*)::int n from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    expect(n?.n).toBe(0)
  })
})

describe('(5) mención escrita «@<número>» sin mentionedJid', () => {
  it('con el número de la línea la atiende; con otro número la ignora', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Aquí estoy' })
    await b.receive(b.msg(b.A, { text: `@${LINE_A.slice(1)} hola, estás?` }))
    expect(b.copilot.runs).toHaveLength(1)
    expect(said(b)).toBe('Aquí estoy')
    await b.receive(b.msg(b.A, { text: '@573009998877 hola, estás?' }))
    expect(b.copilot.runs).toHaveLength(1)
  })
})

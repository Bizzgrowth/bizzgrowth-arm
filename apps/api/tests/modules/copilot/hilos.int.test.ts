import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { COPILOT_HISTORY } from '../../../src/modules/copilot/store'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { resetBench } from '../../support/copilot-matrix'
import { cleanupTestData } from '../../support/int-app'

/*
 * (punto 9) — GRUPO = un hilo por persona; CHAT DIRECTO = un solo hilo. La IA simulada
 * registra el contexto que recibe (`b.copilot.runs`): historial, mensaje citado y propuesta.
 *   - dos personas intercaladas en el grupo: ninguna ve líneas de la otra;
 *   - citar la propuesta de otra persona («no, mejor 3») no la toca: es un pedido nuevo propio;
 *   - citar una respuesta a otra persona: ese mensaje va como contexto (marcado), propuesta propia;
 *   - ventanas (30 min grupo / 2 h directo), recorte por línea y tope de líneas;
 *   - en el grupo cada respuesta sale citando el mensaje de la persona.
 */

let b: CopilotBench
const CARLOS = '+573001110081'
const DIRECT = '+573001110082'
let lauraId = ''
let carlosId = ''

const ref = (req: CopilotRunRequest, title: string) =>
  String(req.properties.find((p) => p.title === title)?.ref)
const edit = (title: string, changes: Record<string, unknown>) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [{ action: 'edit_property', params: { property: ref(req, title), changes } }],
})
const historyText = (run: CopilotRunRequest | undefined) =>
  (run?.history ?? []).map((h) => h.text).join('\n')

async function pendingOf(memberId: string) {
  return b.t.admin<
    {
      payload: { ops: { payload: { changes: Record<string, unknown> } }[] }
      summary_message_id: string | null
    }[]
  >`
    select payload, summary_message_id from public.copilot_actions
    where tenant_id = ${b.A.tenantId} and member_id = ${memberId} and status = 'pending'`
}

beforeAll(async () => {
  b = await copilotBench()
  lauraId = (await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })).id
  carlosId = (await addMember(b.A.client, { name: 'Carlos', phone: CARLOS, canEdit: true })).id
  await addMember(b.A.client, { name: 'Directo', phone: DIRECT, canEdit: true })
  await b.t.admin`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 406', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca'),
           (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 250000000, 'Chía', 'Cundinamarca')`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  await resetBench(b)
  b.clock.set(new Date(Date.now() + 120_000))
})

describe('grupo: un hilo por persona', () => {
  it('Laura (406) y Carlos (101) intercalados: la IA de uno no recibe líneas del otro', async () => {
    b.copilot.reply = edit('Apto 406', { bedrooms: 2 })
    await b.receive(b.mention(b.A, 'LAURA-406 cambia las habitaciones del 406 a 2'))
    b.copilot.reply = edit('Apto 101', { price: 450000000 })
    await b.receive(
      b.mention(b.A, 'CARLOS-101 el precio del 101 a 450 millones', { phone: CARLOS }),
    )
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, 'LAURA otra cosa'))
    await b.receive(b.mention(b.A, 'CARLOS otra cosa', { phone: CARLOS }))
    const [, j1, d2, j2] = b.copilot.runs
    expect(historyText(j1)).not.toContain('LAURA')
    expect(historyText(j1)).not.toContain('406')
    expect(historyText(d2)).toContain('LAURA-406')
    expect(historyText(d2)).not.toContain('CARLOS')
    expect(historyText(d2)).not.toContain('101')
    expect(historyText(j2)).toContain('CARLOS-101')
    expect(historyText(j2)).not.toContain('LAURA')
    // Cada respuesta del copiloto en el grupo sale CITANDO el mensaje de la persona.
    const texts = b.provider.sent.filter((s) => s.kind === 'text' && s.to === GROUP_A)
    expect(texts.length).toBe(4)
    expect(texts.every((s) => Boolean((s as { opts?: { replyTo?: unknown } }).opts?.replyTo))).toBe(
      true,
    )
  })

  it('Carlos cita la propuesta de Laura con «no, mejor 3»: la de Laura no se toca', async () => {
    b.copilot.reply = edit('Apto 406', { bedrooms: 2 })
    await b.receive(b.mention(b.A, 'cambia las habitaciones del 406 a 2'))
    const [laura] = await pendingOf(lauraId)
    const summary = laura?.summary_message_id ?? ''
    b.copilot.reply = edit('Apto 406', { bedrooms: 3 })
    await b.receive(
      b.msg(b.A, {
        phone: CARLOS,
        text: 'no, mejor 3',
        quotedId: summary,
        quotedText: b.said(GROUP_A).at(-1) ?? '',
      }),
    )
    const run = b.copilot.runs.at(-1)
    expect(run?.message.quoted_for_other).toBe(true)
    expect(run?.message.quoted_text).toContain('Habitaciones')
    expect(run?.pending).toBeNull()
    // La de Laura sigue igual; Carlos tiene SU propia propuesta.
    const [still] = await pendingOf(lauraId)
    expect(still?.summary_message_id).toBe(summary)
    expect(still?.payload.ops[0]?.payload.changes).toEqual({ bedrooms: 2 })
    const [mine] = await pendingOf(carlosId)
    expect(mine?.payload.ops[0]?.payload.changes).toEqual({ bedrooms: 3 })
  })

  it('Carlos cita una respuesta a Laura con una pregunta: contexto = ese mensaje', async () => {
    b.copilot.reply = () => ({
      intent: 'answer',
      text: 'El 406 tiene 2 habitaciones y parqueadero.',
    })
    await b.receive(b.mention(b.A, '¿qué tiene el 406?'))
    const [out] = await b.t.admin<{ provider_message_id: string; member_id: string }[]>`
      select provider_message_id, member_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    expect(out?.member_id).toBe(lauraId)
    b.copilot.reply = edit('Apto 406', { bedrooms: 4 })
    await b.receive(
      b.msg(b.A, {
        phone: CARLOS,
        text: '¿y si le ponemos 4?',
        quotedId: out?.provider_message_id ?? '',
        quotedText: 'El 406 tiene 2 habitaciones y parqueadero.',
      }),
    )
    const run = b.copilot.runs.at(-1)
    expect(run?.message.quoted_text).toBe('El 406 tiene 2 habitaciones y parqueadero.')
    expect(run?.message.quoted_for_other).toBe(true)
    expect(historyText(run)).not.toContain('parqueadero')
    expect(await pendingOf(carlosId)).toHaveLength(1)
    expect(await pendingOf(lauraId)).toHaveLength(0)
  })

  it('@mención sin cita: solo su hilo, de los últimos 30 min, ≤ 8 líneas recortadas', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, 'VIEJO pedido de hace rato'))
    b.clock.advance(31 * 60_000)
    await b.receive(b.mention(b.A, `LARGO ${'x'.repeat(1200)}`))
    for (let i = 0; i < 6; i++) {
      b.clock.advance(11_000) // por debajo del límite por minuto (6 por persona)
      await b.receive(b.mention(b.A, `pedido ${i}`))
    }
    b.clock.advance(11_000)
    await b.receive(b.mention(b.A, 'último'))
    expect(b.said(GROUP_A).length).toBe(9)
    const run = b.copilot.runs.at(-1)
    expect(historyText(run)).not.toContain('VIEJO')
    expect(run?.history.length).toBeLessThanOrEqual(COPILOT_HISTORY.group.lines)
    expect(Math.max(...(run?.history ?? []).map((h) => h.text.length))).toBeLessThanOrEqual(
      COPILOT_HISTORY.lineChars + 1,
    )
  })

  it('el mensaje citado entra completo (hasta 1.500) aunque sea más viejo que la ventana', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: `Ficha larga ${'y'.repeat(2000)}` })
    await b.receive(b.mention(b.A, 'muéstrame todo'))
    const [out] = await b.t.admin<{ provider_message_id: string }[]>`
      select provider_message_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    b.clock.advance(3 * 60 * 60_000)
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(
      b.msg(b.A, {
        text: '¿y esto?',
        quotedId: out?.provider_message_id ?? '',
        quotedText: `Ficha larga ${'y'.repeat(2000)}`,
      }),
    )
    const run = b.copilot.runs.at(-1)
    expect(run?.message.quoted_text?.length).toBe(COPILOT_HISTORY.quotedChars)
    expect(run?.message.quoted_for_other).toBe(false)
    expect(run?.history).toEqual([{ role: 'user', name: 'Laura', text: '¿y esto?' }])
  })

  it('la ayuda queda en el historial como una línea corta', async () => {
    await b.receive(b.mention(b.A, 'ayuda'))
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(b.mention(b.A, 'hola'))
    const help = b.copilot.runs.at(-1)?.history.find((h) => h.role === 'assistant')
    expect(help?.text).toBe('(Le mostré la ayuda: lo que puedo hacer por tema.)')
  })
})

describe('chat directo: un solo hilo', () => {
  const direct = (text: string) => b.msg(b.A, { phone: DIRECT, text, isGroup: false })

  it('últimos 12 mensajes de las últimas 2 h; el SÍ suelto aplica si lo último fue el resumen', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(direct('ANTIGUO'))
    b.clock.advance(2 * 60 * 60_000 + 60_000)
    for (let i = 0; i < 8; i++) {
      b.clock.advance(11_000) // por debajo del límite por minuto (6 por persona)
      await b.receive(direct(`mensaje ${i}`))
    }
    b.clock.advance(11_000)
    b.copilot.reply = edit('Apto 101', { bedrooms: 5 })
    await b.receive(direct('ponle 5 habitaciones al 101'))
    const run = b.copilot.runs.at(-1)
    expect(historyText(run)).not.toContain('ANTIGUO')
    expect(run?.history.length).toBe(COPILOT_HISTORY.direct.lines)
    expect(b.said(DIRECT).at(-1)).not.toContain('citando')
    b.clock.advance(61_000)
    await b.receive(direct('sí'))
    expect(b.said(DIRECT).at(-1)).toContain('✅ Guardado')
  })
})

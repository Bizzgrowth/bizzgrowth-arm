import { expect, it } from 'vitest'
import { ANA, type CopilotBench, type CopilotReply, GROUP_A, LAURA } from './copilot'

/*
 * MATRIZ común de cada acción del copiloto que cambia algo: (1) propuesta + SÍ de quien la
 * pidió = queda hecho con el servicio del panel; (2) NO = nada; (3) SÍ de OTRA persona autorizada =
 * «Solo quien pidió…» y nada; (4) «Solo consultar» = no se propone (código `permission` en el
 * monitor). La validación y la otra inmobiliaria las prueba cada archivo con su caso.
 */

export const READER = '+573001110009'
export const LINKED = '+573001110077'

export interface MatrixCase {
  ask: string
  reply: CopilotReply
  /** Texto que debe traer el resumen. */
  summary: string | string[]
  /** Texto que debe traer el resultado tras el SÍ. */
  done: string
  /** Lo que quedó guardado tras el SÍ. */
  applied: () => Promise<void>
  /** Nada cambió (tras NO, SÍ ajeno o «solo consultar»). */
  untouched: () => Promise<void>
  /** Deja los datos como antes del caso feliz. */
  reset: () => Promise<void>
  /** Quién pide (por defecto Laura, sin usuario vinculado). */
  phone?: string
}

export function said(b: CopilotBench) {
  return b.said(GROUP_A).at(-1) ?? ''
}

async function proposalStatus(b: CopilotBench) {
  return b.t.admin<{ status: string; summary_message_id: string | null }[]>`
    select status, summary_message_id from public.copilot_actions
    where tenant_id = ${b.A.tenantId} order by created_at desc limit 1`
}

export async function lastErrorCode(b: CopilotBench): Promise<string | undefined> {
  const [log] = await b.t.admin<{ details: { code: string } }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at desc limit 1`
  return log?.details.code
}

export function actionMatrix(getBench: () => CopilotBench, c: MatrixCase) {
  const phone = c.phone ?? LAURA
  const other = phone === ANA ? LAURA : ANA
  const ask = async (b: CopilotBench, from = phone) => {
    b.copilot.reply = c.reply
    await b.receive(b.mention(b.A, c.ask, { phone: from }))
  }
  const expectSummary = (text: string) => {
    for (const s of Array.isArray(c.summary) ? c.summary : [c.summary]) expect(text).toContain(s)
  }

  it('propone con el resumen y, con el SÍ de quien lo pidió, queda hecho', async () => {
    const b = getBench()
    await c.reset()
    await ask(b)
    expectSummary(said(b))
    await c.untouched()
    await b.yes(b.A, { phone })
    expect(said(b)).toContain(c.done)
    await c.applied()
    expect((await proposalStatus(b))[0]?.status).toBe('applied')
  })

  it('con NO no hace nada', async () => {
    const b = getBench()
    await c.reset()
    await ask(b)
    expectSummary(said(b))
    await b.receive(b.mention(b.A, 'no', { phone }))
    expect(said(b)).toContain('no hice nada')
    await c.untouched()
    expect((await proposalStatus(b))[0]?.status).toBe('cancelled')
  })

  it('el SÍ de otra persona no la confirma', async () => {
    const b = getBench()
    await c.reset()
    await ask(b)
    const [p] = await proposalStatus(b)
    await b.receive(b.msg(b.A, { phone: other, text: 'sí', quotedId: p?.summary_message_id ?? '' }))
    expect(said(b)).toContain('Solo quien pidió ese cambio lo puede confirmar')
    await c.untouched()
    expect((await proposalStatus(b))[0]?.status).toBe('pending')
  })

  it('«Solo consultar» no puede proponerlo', async () => {
    const b = getBench()
    await c.reset()
    await ask(b, READER)
    expect(said(b)).toContain('Tú puedes consultar')
    expect(await proposalStatus(b)).toEqual([])
    expect(await lastErrorCode(b)).toBe('permission')
    await c.untouched()
  })
}

/** Limpieza entre casos (cada prueba arranca sin propuestas ni bitácora). */
export async function resetBench(b: CopilotBench) {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.ai.runs.splice(0)
  b.t.queue.clear()
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
}

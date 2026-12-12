import type { CopilotConfirmConfig } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
  STRANGER,
} from '../../support/copilot'
import { ANA_LID, copilotReactions } from '../../support/copilot-reactions'
import { cleanupTestData } from '../../support/int-app'

/*
 * (COPILOTO-REGLAS B7) — Emojis de confirmación CONFIGURABLES, como REACCIÓN y como MENSAJE.
 * Lo que se demuestra: (1) todo emoji pasa primero por los filtros del copiloto (chat de ESA
 * inmobiliaria, interruptor, persona autorizada y encendida, propuesta SUYA) y nunca llega a la IA
 * (`copilot.runs` no crece y la memoria del chat no lo lleva); (2) el mensaje que es solo un emoji
 * sigue las reglas del SÍ escrito (grupo citando el resumen; 1:1 suelto); (3) la lista y los
 * interruptores de la inmobiliaria rigen al instante. Números e ids ficticios.
 */

let b: CopilotBench
let propertyId = ''
let rx: ReturnType<typeof copilotReactions>

const DEFAULTS: CopilotConfirmConfig = {
  yes: ['👍', '✅', '✔️', '👌'],
  no: ['👎', '❌', '🚫'],
  asReaction: true,
  asMessage: true,
}

const editReply = (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'edit_property',
      params: {
        property: String(req.properties.find((p) => p.title === 'Apto 101')?.ref),
        changes: { bedrooms: 3 },
      },
    },
  ],
})

async function configure(patch: Partial<CopilotConfirmConfig>) {
  const res = await b.A.client.put('/v1/tenant/copilot/confirm', { ...DEFAULTS, ...patch })
  expect(res.status).toBe(200)
}

/** Propuesta de Laura (3 habitaciones al 101); devuelve el id del resumen. */
async function propose(group = true): Promise<string> {
  b.copilot.reply = editReply
  await b.receive(
    group
      ? b.mention(b.A, 'ponle 3 habitaciones al 101')
      : b.msg(b.A, { isGroup: false, text: 'ponle 3 habitaciones al 101' }),
  )
  const [p] = await b.t.admin<{ summary_message_id: string }[]>`
    select summary_message_id from public.copilot_actions
    where tenant_id = ${b.A.tenantId} and status = 'pending'`
  expect(p?.summary_message_id).toBeTruthy()
  return p?.summary_message_id ?? ''
}

/** Mensaje de grupo citando el resumen (sin mención: responder a la línea ya la despierta). */
const quoting = (summary: string, text: string, phone = LAURA) =>
  b.receive(b.msg(b.A, { phone, text, quotedId: summary }))
const direct = (text: string) => b.receive(b.msg(b.A, { isGroup: false, text }))

async function state() {
  const [p] = await b.t.admin<{ status: string }[]>`
    select status from public.copilot_actions where tenant_id = ${b.A.tenantId}
    order by created_at desc limit 1`
  const [r] = await b.t.admin<{ bedrooms: number }[]>`
    select bedrooms from public.properties where id = ${propertyId}`
  return { status: p?.status, bedrooms: r?.bedrooms }
}

async function ignoredReasons() {
  const rows = await b.t.admin<{ details: { reason: string } }[]>`
    select details from public.monitor_process_logs
    where tenant_id = ${b.A.tenantId} and step = 'copilot_ignored' order by logged_at`
  return rows.map((r) => r.details.reason)
}

const lastSaid = (to: string) => b.said(to).at(-1) ?? ''

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  rx = copilotReactions(b, { secret: 'secreto-webhook', token: 'token-instancia' })
  await rx.signWebhook()
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')
    returning id`
  propertyId = p?.id ?? ''
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.clock.set(new Date())
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.t.queue.clear()
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await b.t.admin`delete from public.monitor_process_logs where tenant_id = ${b.A.tenantId}`
  await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
  await b.t.admin`update public.copilot_members set status = 'authorized'
    where tenant_id = ${b.A.tenantId}`
  await b.t.admin`update public.tenants set copilot_enabled = true where id = ${b.A.tenantId}`
  await configure({})
})

describe('mensaje que es solo un emoji = el SÍ / NO escrito', () => {
  it('grupo: 👍 citando el resumen aplica sin IA; el resumen explica los emojis', async () => {
    const summary = await propose()
    expect(lastSaid(GROUP_A)).toContain('También vale reaccionar con 👍 o 👎, o responder')
    await quoting(summary, '👍')
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    expect(lastSaid(GROUP_A)).toContain('✅ Guardado')
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('grupo: «👍👍» y 👍🏾 (tono de piel) citando también confirman; 👎 cancela', async () => {
    let summary = await propose()
    await quoting(summary, '👍👍')
    expect((await state()).status).toBe('applied')
    await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
    b.clock.advance(61_000)
    summary = await propose()
    await quoting(summary, ' 👍🏾 ')
    expect((await state()).status).toBe('applied')
    await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
    b.clock.advance(61_000)
    summary = await propose()
    await quoting(summary, '👎')
    expect((await state()).status).toBe('cancelled')
    expect(lastSaid(GROUP_A)).toBe('Listo, no hice nada.')
    expect(b.copilot.runs).toHaveLength(3)
  })

  it('grupo sin citar el resumen (con @ y 👍): no confirma y pide citarlo', async () => {
    await propose()
    await b.receive(b.mention(b.A, '👍'))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(lastSaid(GROUP_A)).toContain('citando el resumen')
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('1:1: 👍 suelto (lo último del copiloto fue el resumen) confirma', async () => {
    await propose(false)
    expect(lastSaid(LAURA)).toContain('También vale reaccionar o responder con 👍 o 👎.')
    await direct('👍')
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('el emoji no llega a la IA ni en la memoria del chat', async () => {
    await propose(false)
    // El reloj de prueba no avanza solo: con la misma hora el orden del historial quedaba al azar.
    b.clock.advance(1000)
    await direct('👍')
    b.clock.advance(1000)
    b.copilot.reply = () => ({ intent: 'answer', text: 'Listo.' })
    await direct('¿y el 101 cómo quedó?')
    const asked = (b.copilot.runs.at(-1)?.history ?? []).filter((h) => h.role === 'user')
    expect(asked.map((h) => h.text)).toEqual([
      'ponle 3 habitaciones al 101',
      '¿y el 101 cómo quedó?',
    ])
  })
})

describe('SEGURIDAD: filtros antes de cualquier IA', () => {
  it('persona NO registrada responde 👍 citando o reacciona 👍: nada, sin IA', async () => {
    const summary = await propose()
    await quoting(summary, '👍', STRANGER)
    await rx.webhook(
      rx.reaction({ target: summary, emoji: '👍', phone: STRANGER, lid: '201000000000999' }),
    )
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(b.said(GROUP_A).filter((t) => t.includes('Guardado'))).toEqual([])
    expect(b.copilot.runs).toHaveLength(1)
    expect(await ignoredReasons()).toContain('unknown_sender')
  })

  it('OTRA persona registrada: su 👍 no aplica la propuesta ajena (mensaje ni reacción)', async () => {
    const summary = await propose()
    await quoting(summary, '👍', ANA)
    expect(lastSaid(GROUP_A)).toBe('Solo quien pidió ese cambio lo puede confirmar.')
    await rx.webhook(rx.reaction({ target: summary, emoji: '👍', phone: ANA, lid: ANA_LID }))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('copiloto apagado o persona apagada: el 👍 se ignora', async () => {
    const summary = await propose()
    await b.t.admin`update public.tenants set copilot_enabled = false where id = ${b.A.tenantId}`
    await quoting(summary, '👍')
    await b.t.admin`update public.tenants set copilot_enabled = true where id = ${b.A.tenantId}`
    await b.t.admin`update public.copilot_members set status = 'excluded'
      where tenant_id = ${b.A.tenantId} and phone = ${LAURA}`
    await quoting(summary, '👍')
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(await ignoredReasons()).toEqual(['copilot_off', 'excluded'])
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('emoji fuera de la lista (❤️) o sin nada pendiente: no confirma, no responde, sin IA', async () => {
    const summary = await propose()
    await quoting(summary, '❤️')
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    const before = b.said(GROUP_A).length
    await quoting(summary, '👍')
    expect(b.said(GROUP_A)).toHaveLength(before)
    expect(await ignoredReasons()).toEqual(['emoji_only', 'emoji_no_pending'])
    expect(b.copilot.runs).toHaveLength(1)
    const rows = await b.t.admin<{ status: string; reason: string }[]>`
      select status, reason from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and reason like 'emoji%' order by created_at`
    expect(rows.map((r) => r.status)).toEqual(['ignored', 'ignored'])
  })
})

describe('la lista y los interruptores de la inmobiliaria rigen al instante', () => {
  it('🔥 configurado confirma (mensaje y reacción); 👍 quitado ya no', async () => {
    await configure({ yes: ['🔥'], no: ['👎'] })
    let summary = await propose()
    expect(lastSaid(GROUP_A)).toContain('También vale reaccionar con 🔥 o 👎')
    await quoting(summary, '👍')
    expect((await state()).status).toBe('pending')
    await quoting(summary, '🔥')
    expect((await state()).status).toBe('applied')
    await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
    b.clock.advance(61_000)
    summary = await propose()
    await rx.webhook(rx.reaction({ target: summary, emoji: '👍' }))
    expect((await state()).status).toBe('pending')
    await rx.webhook(rx.reaction({ target: summary, emoji: '🔥' }))
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    expect(b.copilot.runs).toHaveLength(2)
  })

  it('«como reacción» apagado: la reacción no confirma pero el mensaje sí', async () => {
    await configure({ asReaction: false })
    const summary = await propose()
    expect(lastSaid(GROUP_A)).toContain('También vale responder con 👍 o 👎 citándolo.')
    await rx.webhook(rx.reaction({ target: summary, emoji: '👍' }))
    expect((await state()).status).toBe('pending')
    expect(await ignoredReasons()).toEqual(['reaction_off'])
    await quoting(summary, '👍')
    expect((await state()).status).toBe('applied')
  })

  it('«como mensaje» apagado: el mensaje no confirma (ni va a la IA) pero la reacción sí', async () => {
    await configure({ asMessage: false })
    const summary = await propose()
    expect(lastSaid(GROUP_A)).toContain('También vale reaccionar con 👍 o 👎 a este mensaje.')
    await quoting(summary, '👍')
    expect((await state()).status).toBe('pending')
    expect(await ignoredReasons()).toEqual(['emoji_only'])
    expect(b.copilot.runs).toHaveLength(1)
    await rx.webhook(rx.reaction({ target: summary, emoji: '👍' }))
    expect((await state()).status).toBe('applied')
  })

  it('ambos apagados: el resumen no menciona emojis', async () => {
    await configure({ asMessage: false, asReaction: false })
    await propose(false)
    expect(lastSaid(LAURA)).not.toContain('También vale')
  })
})

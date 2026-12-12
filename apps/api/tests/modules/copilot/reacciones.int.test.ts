import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import {
  ANA,
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  LAURA,
} from '../../support/copilot'
import { ANA_LID, copilotReactions, LAURA_LID, pnJid } from '../../support/copilot-reactions'
import { cleanupTestData } from '../../support/int-app'
import { seedConversation } from '../inbox/inbox.test-helper'

/*
 * 👍 / 👎 SOBRE EL RESUMEN (reglas B1 y B4) con el webhook REAL de Evolution 2.3.8: la
 * reacción llega como `messages.upsert` con `message.reactionMessage` y la `key` del upsert trae el
 * chat y quién reaccionó (`participant` / `participantAlt` en grupo; `remoteJid` + `senderPn` en
 * 1:1), a veces con `contextInfo` FUERA de `message`. Solo vale la de la persona que pidió, sobre
 * SU resumen pendiente; todo lo demás se ignora sin IA. Las reacciones de clientes siguen en la
 * Bandeja. Números, LID e ids ficticios.
 */

let b: CopilotBench
let propertyId = ''
let webhook: ReturnType<typeof copilotReactions>['webhook']
let reaction: ReturnType<typeof copilotReactions>['reaction']
let nextSeq: () => number
const LAURA_DIRECT = `${LAURA_LID}@lid`

const editReply = (bedrooms: number) => (req: CopilotRunRequest) => ({
  intent: 'actions' as const,
  ops: [
    {
      action: 'edit_property',
      params: {
        property: String(req.properties.find((p) => p.title === 'Apto 101')?.ref),
        changes: { bedrooms },
      },
    },
  ],
})

/** Propuesta de Laura (3 habitaciones al 101) en el grupo o en su chat directo; id del resumen. */
async function propose(group = true): Promise<string> {
  b.copilot.reply = editReply(3)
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

/** Lo que salió por la línea después del resumen (texto y a qué mensaje citó). */
const repliesAfter = (summaryId: string) => {
  const at = b.provider.sent.findIndex(
    (s) => s.kind === 'text' && (s.text ?? '').includes('Responde *SÍ*'),
  )
  return b.provider.sent
    .slice(at + 1)
    .filter((s) => s.kind === 'text')
    .map((s) => ({
      to: s.to,
      text: s.text ?? '',
      quoted: (s as { opts?: { replyTo?: { id: string } } }).opts?.replyTo?.id === summaryId,
    }))
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, { name: 'Ana', phone: ANA, canEdit: true })
  const rx = copilotReactions(b, { secret: 'secreto-webhook', token: 'token-instancia' })
  await rx.signWebhook()
  ;({ webhook, reaction, nextSeq } = rx)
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
})

describe('👍 / 👎 de quien pidió, sobre su resumen pendiente', () => {
  it('grupo: 👍 = SÍ (aplica, responde citando el resumen, sin IA y queda en la bitácora)', async () => {
    const summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👍' }))
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    const out = repliesAfter(summary)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ to: GROUP_A, quoted: true })
    expect(out[0]?.text).toContain('✅ Guardado')
    expect(b.copilot.runs).toHaveLength(1)
    const [row] = await b.t.admin<{ status: string; reason: string; text: string }[]>`
      select status, reason, text from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and reason like 'reaction%'`
    expect(row).toEqual({ status: 'handled', reason: 'reaction_yes', text: '👍' })
  })

  it('grupo: 👎 = NO (cancela y dice «Listo, no hice nada.»)', async () => {
    const summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👎' }))
    expect(await state()).toEqual({ status: 'cancelled', bedrooms: 0 })
    expect(repliesAfter(summary)).toEqual([
      { to: GROUP_A, text: 'Listo, no hice nada.', quoted: true },
    ])
  })

  it('chat directo (LID + senderPn, `contextInfo` fuera de `message`): 👍 aplica', async () => {
    const summary = await propose(false)
    await webhook(reaction({ target: summary, emoji: '👍', group: false, contextOutside: true }))
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    const out = repliesAfter(summary)
    expect(out[0]).toMatchObject({ to: LAURA_DIRECT, quoted: true })
    expect(out[0]?.text).toContain('✅ Guardado')
  })

  it('tonos de piel y variantes: 👍🏽 y ✔️ = SÍ; 👎🏿 = NO', async () => {
    let summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👍🏽' }))
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
    summary = await propose()
    await webhook(reaction({ target: summary, emoji: '✔️' }))
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    await b.t.admin`update public.properties set bedrooms = 0 where id = ${propertyId}`
    summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👎🏿' }))
    expect((await state()).status).toBe('cancelled')
  })

  it('vencida: 👍 responde que venció y no aplica', async () => {
    const summary = await propose()
    b.clock.advance(11 * 60_000)
    await webhook(reaction({ target: summary, emoji: '👍' }))
    expect(await state()).toEqual({ status: 'expired', bedrooms: 0 })
    expect(repliesAfter(summary)[0]?.text).toContain('ya venció')
  })
})

describe('lo que NO confirma (se ignora en silencio, sin IA)', () => {
  it('👍 de OTRA persona autorizada sobre el resumen ajeno', async () => {
    const summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👍', phone: ANA, lid: ANA_LID }))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(repliesAfter(summary)).toEqual([])
    expect(await ignoredReasons()).toEqual(['reaction_other_member'])
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('👍 sobre otro mensaje (no el resumen)', async () => {
    const summary = await propose()
    await webhook(reaction({ target: 'OTRO-MENSAJE', emoji: '👍' }))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(repliesAfter(summary)).toEqual([])
    expect(await ignoredReasons()).toEqual(['reaction_not_summary'])
  })

  it('persona apagada: su 👍 no aplica', async () => {
    const summary = await propose()
    await b.t.admin`update public.copilot_members set status = 'excluded'
      where tenant_id = ${b.A.tenantId} and phone = ${LAURA}`
    await webhook(reaction({ target: summary, emoji: '👍' }))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(repliesAfter(summary)).toEqual([])
    expect(await ignoredReasons()).toEqual(['excluded'])
  })

  it('otro emoji (❤️) y quitar la reacción: no hacen nada', async () => {
    const summary = await propose()
    await webhook(reaction({ target: summary, emoji: '❤️' }))
    await webhook(reaction({ target: summary, emoji: '' }))
    expect(await state()).toEqual({ status: 'pending', bedrooms: 0 })
    expect(repliesAfter(summary)).toEqual([])
    expect(await ignoredReasons()).toEqual(['reaction_other', 'reaction_removed'])
    expect(b.copilot.runs).toHaveLength(1)
  })

  it('quitar el 👍 después de aplicar no deshace nada; la reacción de la línea se descarta', async () => {
    const summary = await propose()
    await webhook(reaction({ target: summary, emoji: '👍' }))
    await webhook(reaction({ target: summary, emoji: '' }))
    const own = reaction({ target: summary, emoji: '👎' })
    await webhook({ ...own, key: { ...own.key, fromMe: true } })
    expect(await state()).toEqual({ status: 'applied', bedrooms: 3 })
    expect(repliesAfter(summary)).toHaveLength(1)
  })
})

describe('reacciones de clientes', () => {
  it('en un chat normal siguen yendo a la Bandeja (y no entran al copiloto)', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Cliente',
      channelId: b.A.channelId,
      text: 'hola',
      inboundHoursAgo: 0.1,
    })
    const [lead] = await b.t.admin<{ phone: string }[]>`
      select phone from public.leads where id = ${c.leadId}`
    await b.t.admin`insert into public.messages (tenant_id, conversation_id, role, content,
      whatsapp_message_id, channel_id, delivery_status)
      values (${b.A.tenantId}, ${c.convId}, 'assistant', 'Te espero el jueves', 'WAM-T206',
        ${b.A.channelId}, 'delivered')`
    const phone = lead?.phone ?? ''
    await webhook(
      {
        key: { remoteJid: pnJid(phone), fromMe: false, id: `RX-${nextSeq()}` },
        pushName: 'Cliente',
        message: {
          reactionMessage: {
            key: { remoteJid: pnJid(phone), fromMe: true, id: 'WAM-T206' },
            text: '👍',
          },
        },
        messageType: 'reactionMessage',
        messageTimestamp: Math.floor(Date.now() / 1000),
      },
      false,
    )
    expect(b.t.queue.pending.filter((j) => j.name === JOB_NAMES.inbound)).toHaveLength(0)
    const [m] = await b.t.admin<{ reactions: unknown }[]>`
      select reactions from public.messages where whatsapp_message_id = 'WAM-T206'`
    expect(JSON.stringify(m?.reactions)).toContain('👍')
    expect(await ignoredReasons()).toEqual([])
  })
})

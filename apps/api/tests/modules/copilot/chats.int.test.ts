import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { JOB_NAMES } from '../../../src/integrations/runtime'
import { dispatchOutbox } from '../../../src/jobs/outbox'
import { withinContactHours } from '../../../src/modules/messaging/contact-hours'
import { addMember, type CopilotBench, copilotBench, GROUP_A, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'
import { addMessage, seedConversation } from '../inbox/inbox.test-helper'

/*
 * Chats y escalaciones desde el copiloto: «contéstale» (encender la IA en el chat Y enviar
 * la respuesta de una vez, sin que el Empleado IA conteste dos veces), borrador de la IA cuando no
 * dictan el texto, ventana de 24 h, pausar la IA y resolver una escalación (exige usuario del
 * equipo vinculado). Mismos servicios de la Bandeja y de Escalaciones.
 */

let b: CopilotBench
const LINKED = '+573001110077'
const refOf = (req: CopilotRunRequest, name: string) =>
  String(req.leads.find((l) => l.name === name)?.ref)
const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''

async function settle() {
  b.clock.set(new Date(Date.now() + 10_000)) // más que el silencio de 8 s
  for (let i = 0; i < 3; i++) await dispatchOutbox(b.t.deps)
  await b.t.queue.runAll((n) => n === JOB_NAMES.reply)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  await addMember(b.A.client, {
    name: 'Admin vinculado',
    phone: LINKED,
    canEdit: true,
    userId: b.A.userId,
  })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.copilot.runs.splice(0)
  b.ai.runs.splice(0)
  b.t.queue.clear()
  await dispatchOutbox(b.t.deps)
  b.t.queue.clear()
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
})

describe('«contéstale»: encender la IA y responder ya', () => {
  it('con texto dictado: propone, y tras el SÍ envía y enciende (sin doble respuesta)', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Daniel',
      channelId: b.A.channelId,
      botPaused: true,
      status: 'escalated',
      text: '¿hay visita el jueves?',
      inboundHoursAgo: 0.1,
    })
    await b.t
      .admin`insert into public.escalations (tenant_id, lead_id, conversation_id, reason, status)
      values (${b.A.tenantId}, ${c.leadId}, ${c.convId}, 'other', 'open')`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'resume_and_reply',
          params: { lead: refOf(req, 'Daniel'), text: 'Sí, hay visita el jueves a las 10 a. m.' },
        },
      ],
    })
    await b.receive(
      b.mention(b.A, 'préndete en el chat de Daniel y dile que sí hay visita el jueves'),
    )
    // Consulta: la IA ve el chat con la IA en pausa (y por qué) y la escalación abierta (con
    // el estado en español, como lo lee la persona).
    const req = b.copilot.runs[0]
    const daniel = req?.leads.find((l) => l.name === 'Daniel') as { chat: Record<string, unknown> }
    expect(daniel.chat).toMatchObject({ ai_paused: true, paused_reason: 'manual' })
    expect(req?.escalations.some((e) => e.reason === 'other' && e.status === 'Abierta')).toBe(true)
    expect(lastSaid()).toContain('Encender el Empleado IA en el chat de *Daniel*')
    expect(lastSaid()).toContain('«Sí, hay visita el jueves a las 10 a. m.»')

    await b.yes(b.A)
    expect(lastSaid()).toContain('Respondí a Daniel')
    await settle()
    // Salió por el camino de la Bandeja, al cliente.
    expect(
      b.provider.sent.some(
        (s) => s.text === 'Sí, hay visita el jueves a las 10 a. m.' && s.to !== GROUP_A,
      ),
    ).toBe(true)
    const [conv] = await b.t.admin<{ bot_paused: boolean }[]>`
      select bot_paused from public.conversations where id = ${c.convId}`
    expect(conv?.bot_paused).toBe(false)
    // El turno de «devolver el control» ve que ya se respondió: el Empleado IA no repite.
    expect(b.ai.runs).toHaveLength(0)
  })

  it('sin texto: la IA prepara la respuesta al último mensaje del cliente y la muestra', async () => {
    await seedConversation(b.t, b.A.tenantId, {
      name: 'Laura',
      channelId: b.A.channelId,
      botPaused: true,
      text: '¿El 101 tiene parqueadero?',
      inboundHoursAgo: 0.2,
    })
    b.copilot.reply = (req) =>
      req.mode === 'draft_reply'
        ? { intent: 'answer', text: '¡Hola Laura! Sí, el 101 tiene un parqueadero.' }
        : {
            intent: 'actions',
            ops: [{ action: 'resume_and_reply', params: { lead: refOf(req, 'Laura') } }],
          }
    await b.receive(b.mention(b.A, 'contéstale a Laura'))
    const draft = b.copilot.runs.find((r) => r.mode === 'draft_reply')
    expect(draft?.draft?.messages.at(-1)).toMatchObject({
      role: 'user',
      text: '¿El 101 tiene parqueadero?',
    })
    expect(lastSaid()).toContain('«¡Hola Laura! Sí, el 101 tiene un parqueadero.»')
  })

  it('fuera de la ventana de 24 h: no propone enviar', async () => {
    await seedConversation(b.t, b.A.tenantId, {
      name: 'Pedro',
      channelId: b.A.channelId,
      text: 'hola',
      inboundHoursAgo: 30,
    })
    b.copilot.reply = (req) => ({
      intent: 'improve_message',
      lead: refOf(req, 'Pedro'),
      text: 'Hola Pedro, ¿sigues interesado?',
    })
    await b.receive(b.mention(b.A, 'mejórame este mensaje para Pedro: sigues interesado?'))
    expect(lastSaid()).toContain('su ventana de 24 h está cerrada')
    const [log] = await b.t.admin<{ details: { code: string } }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${b.A.tenantId} and step = 'copilot_error' order by logged_at desc limit 1`
    expect(log?.details.code).toBe('window_closed')
    const rows = await b.t
      .admin`select id from public.copilot_actions where tenant_id = ${b.A.tenantId}`
    expect(rows).toHaveLength(0)
  })

  it('Ley 2300: si lo último no es del cliente, fuera del horario no propone escribirle', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Camila',
      channelId: b.A.channelId,
      text: 'gracias',
      inboundHoursAgo: 0.05,
    })
    await addMessage(b.t, b.A.tenantId, c.convId, 'assistant', 'Con gusto, Camila', {})
    // Próximo momento fuera de la franja (noche, domingo o festivo), dentro de las 24 h.
    let at = Date.now() + 5 * 60_000
    while (withinContactHours(new Date(at), { timeZone: 'America/Bogota' })) at += 15 * 60_000
    b.clock.set(new Date(at))
    b.copilot.reply = (req) => ({
      intent: 'improve_message',
      lead: refOf(req, 'Camila'),
      text: 'Hola Camila, ¿pudiste ver las fotos?',
    })
    await b.receive(b.mention(b.A, 'escríbele a Camila si vio las fotos'))
    expect(lastSaid()).toContain('Ley 2300')
    b.clock.set(new Date())
  })

  it('apagar la IA en un chat («lo atiendo yo») con el mismo servicio de la Bandeja', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, {
      name: 'Sofía',
      channelId: b.A.channelId,
      text: 'buenas',
    })
    await addMessage(b.t, b.A.tenantId, c.convId, 'assistant', 'Hola Sofía', {})
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [{ action: 'pause_bot', params: { lead: refOf(req, 'Sofía') } }],
    })
    await b.receive(b.mention(b.A, 'apágate con Sofía, la atiendo yo'))
    expect(lastSaid()).toContain('Apagar el Empleado IA en el chat de *Sofía*')
    await b.yes(b.A)
    const [conv] = await b.t.admin<{ bot_paused: boolean; bot_paused_reason: string }[]>`
      select bot_paused, bot_paused_reason from public.conversations where id = ${c.convId}`
    expect(conv).toMatchObject({ bot_paused: true, bot_paused_reason: 'manual' })
  })
})

describe('escalaciones', () => {
  it('resolver exige persona vinculada a un usuario del equipo; vinculada, se resuelve', async () => {
    const c = await seedConversation(b.t, b.A.tenantId, { name: 'Marta', channelId: b.A.channelId })
    await b.t
      .admin`insert into public.escalations (tenant_id, lead_id, conversation_id, reason, status)
      values (${b.A.tenantId}, ${c.leadId}, ${c.convId}, 'other', 'open')`
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        {
          action: 'resolve_escalation',
          params: {
            escalation: String(
              req.escalations.find((e) => e.lead === refOf(req, 'Marta'))?.ref ?? 'E1',
            ),
            note: 'No era necesaria',
          },
        },
      ],
    })
    // Laura no está vinculada: ni siquiera se le ofrece la acción.
    await b.receive(b.mention(b.A, 'descarta la escalación de Marta, no es necesaria'))
    expect(b.copilot.runs.at(-1)?.capabilities.map((c) => c.name)).not.toContain(
      'resolve_escalation',
    )
    expect(lastSaid()).toContain(
      'un administrador debe vincular tu WhatsApp a tu usuario del equipo en Configuración › Notificaciones › Copiloto del equipo',
    )

    await b.receive(
      b.mention(b.A, 'descarta la escalación de Marta, no es necesaria', { phone: LINKED }),
    )
    expect(lastSaid()).toContain('Resolver la escalación')
    await b.yes(b.A, { phone: LINKED })
    expect(lastSaid()).toContain('resuelta')
    const [esc] = await b.t.admin<{ status: string; resolution_notes: string }[]>`
      select status, resolution_notes from public.escalations where lead_id = ${c.leadId}`
    expect(esc).toMatchObject({ status: 'resolved', resolution_notes: 'No era necesaria' })
  })
})

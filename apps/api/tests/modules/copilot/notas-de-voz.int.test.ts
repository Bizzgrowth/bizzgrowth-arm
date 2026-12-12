import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'

/*
 * Producción: una nota de voz en el grupo del copiloto se descartaba como «sin texto». Ahora
 * se transcribe (mismo transcriptor que la IA de clientes) SOLO cuando ya se sabe que es de una persona
 * autorizada y es para el copiloto: chat directo, o en un grupo RESPONDIENDO a un mensaje suyo (un
 * audio no lleva mención). Un audio suelto en el grupo se ignora y ni siquiera se descarga.
 */

let b: CopilotBench
const voice = (o: Parameters<CopilotBench['msg']>[1] = {}) =>
  b.msg(b.A, {
    type: 'audio',
    text: '',
    mediaRef: { id: `AUD-${Math.random()}`, mimeType: 'audio/ogg; codecs=opus' },
    ...o,
  })

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
})
afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('notas de voz al copiloto', () => {
  it('en el grupo, un audio suelto (sin responder al copiloto) se ignora y no se descarga', async () => {
    const before = b.downloads.length
    const runs = b.copilot.runs.length
    await b.receive(voice())
    expect(b.downloads.length).toBe(before)
    expect(b.copilot.runs.length).toBe(runs)
  })

  it('en el grupo, un audio que RESPONDE a un mensaje del copiloto se transcribe y llega como texto', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: '¿En qué te ayudo?' })
    await b.receive(b.mention(b.A, 'hola'))
    const [out] = await b.t.admin<{ provider_message_id: string }[]>`
      select provider_message_id from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    b.copilot.reply = () => ({ intent: 'answer', text: 'Listo' })
    await b.receive(voice({ quotedId: out?.provider_message_id ?? '' }))
    expect(b.copilot.runs.at(-1)?.message.text).toBe('audio transcrito')
  })

  it('en el chat directo, el audio se transcribe sin necesidad de responder', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Listo' })
    const runs = b.copilot.runs.length
    await b.receive(voice({ isGroup: false }))
    expect(b.copilot.runs.length).toBe(runs + 1)
    expect(b.copilot.runs.at(-1)?.message.text).toBe('audio transcrito')
  })
})

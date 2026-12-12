import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { VoiceSummaryRequest, VoiceSummaryResult } from '../../../src/integrations/ai/assist'
import { clearMediaCache } from '../../../src/modules/messaging/pipeline/media-understanding'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { cleanupTestData } from '../../support/int-app'
import { oggOf } from '../../support/ogg'

/*
 * Nota de voz LARGA de una persona del equipo al copiloto: además de entenderla, la
 * respuesta lleva ARRIBA un resumen de 3 líneas y los pendientes, en UN SOLO mensaje (nunca uno de
 * más). Umbral y encendido en Configuración › Bandeja; corta, apagado o si el resumen falla: la
 * respuesta de siempre. IA simulada (sin gastar).
 */

let b: CopilotBench
const summaries: VoiceSummaryRequest[] = []
let summary: () => VoiceSummaryResult | Error = () => ({
  lines: ['Daniel quiere ver el 204 el sábado', 'Pide las fotos del 101'],
  todos: ['Agendar visita al 204 el sábado 10 a. m.', 'Enviar fotos del 101 a Daniel'],
  fallback: false,
  usage: { tokens_in: 80, tokens_out: 30, model: 'deepseek-flash', provider: 'deepseek' },
})
let seconds = 95

const voice = () =>
  b.msg(b.A, {
    isGroup: false,
    type: 'audio',
    text: '',
    mediaRef: { id: `AUD-${Math.random()}`, mimeType: 'audio/ogg; codecs=opus' },
  })

const setInbox = async (inbox: Record<string, unknown>) => {
  const res = await b.A.client.patch('/v1/tenant', { settings: { inbox } })
  expect(res.status).toBe(200)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })
  const download = b.provider.provider.downloadMedia.bind(b.provider.provider)
  b.provider.provider.downloadMedia = async (ref) =>
    ref.id.startsWith('AUD-') ? { data: oggOf(seconds), mimeType: 'audio/ogg' } : download(ref)
  b.ai.ai.assist = {
    async summarizeVoice(req) {
      summaries.push(req)
      const r = summary()
      if (r instanceof Error) throw r
      return r
    },
    async suggestReply() {
      return { text: null, gaps: [], fallback: true }
    },
  }
  b.copilot.reply = () => ({ intent: 'answer', text: 'Listo, ya reviso lo del 204.' })
})

beforeEach(() => {
  b.provider.clear()
  clearMediaCache()
  seconds = 95
  // El tope de pedidos por minuto de la persona no debe cruzarse entre pruebas.
  b.clock.advance(61_000)
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('nota de voz larga al copiloto ', () => {
  it('UN solo mensaje: el resumen y los pendientes arriba, la respuesta del copiloto abajo', async () => {
    const runs = b.copilot.runs.length
    await b.receive(voice())
    const texts = b.said(LAURA)
    expect(texts).toHaveLength(1)
    const [reply] = texts
    expect(reply?.startsWith('🎙️ *Resumen de tu nota de voz* (1:35)\n• Daniel quiere ver')).toBe(
      true,
    )
    expect(reply).toContain('*Pendientes*\n• Agendar visita al 204 el sábado 10 a. m.')
    expect(reply?.endsWith('\n\nListo, ya reviso lo del 204.')).toBe(true)
    // El copiloto entendió la nota (su turno de siempre) y el resumen fue del equipo.
    expect(b.copilot.runs.length).toBe(runs + 1)
    expect(b.copilot.runs.at(-1)?.message.text).toBe('audio transcrito')
    expect(summaries.at(-1)).toMatchObject({
      speaker: 'team',
      seconds: 95,
      transcript: 'audio transcrito',
    })
    // Monitor sin contenido.
    const [step] = await b.t.admin<{ details: Record<string, unknown> }[]>`
      select details from public.monitor_process_logs
      where tenant_id = ${b.A.tenantId} and step = 'voice_summary' order by logged_at desc limit 1`
    expect(step?.details).toMatchObject({ speaker: 'team', seconds: 95, lines: 2, todos: 2 })
  })

  it('corta (bajo el umbral): sin resumen ni llamada extra', async () => {
    seconds = 30
    const n = summaries.length
    await b.receive(voice())
    expect(b.said(LAURA)).toEqual(['Listo, ya reviso lo del 204.'])
    expect(summaries.length).toBe(n)
  })

  it('umbral configurable: con 120 s, una de 95 s ya no se resume', async () => {
    await setInbox({ voice_summary_min_seconds: 120 })
    const n = summaries.length
    await b.receive(voice())
    expect(b.said(LAURA)).toEqual(['Listo, ya reviso lo del 204.'])
    expect(summaries.length).toBe(n)
    await setInbox({ voice_summary_min_seconds: 60 })
  })

  it('apagado en Configuración › Bandeja: la respuesta de siempre', async () => {
    await setInbox({ voice_summary_team: false })
    const n = summaries.length
    await b.receive(voice())
    expect(b.said(LAURA)).toEqual(['Listo, ya reviso lo del 204.'])
    expect(summaries.length).toBe(n)
    await setInbox({ voice_summary_team: true })
  })

  it('si el resumen falla, sale solo la respuesta (un mensaje, sin error para la persona)', async () => {
    summary = () => new Error('caída')
    await b.receive(voice())
    expect(b.said(LAURA)).toEqual(['Listo, ya reviso lo del 204.'])
  })
})

import { type CopilotHistoryEntry, copilotHistoryPageSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { CopilotRunRequest } from '../../../src/integrations/ai/copilot'
import { MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import { purgeExpiredCopilotVoice } from '../../../src/modules/copilot/voice-retention'
import { addMember, type CopilotBench, copilotBench, LAURA } from '../../support/copilot'
import { copilotReactions } from '../../support/copilot-reactions'
import { cleanupTestData } from '../../support/int-app'

/*
 * (1) el historial guarda el texto REAL que recibió la persona y la nota corta solo
 * viaja a la IA como memoria; (2) retención de 90 días de las notas de voz del copiloto; (3) versión
 * AAC (Safari/iOS) de esas notas; (4) la reacción 👍/👎 deja su traza `copilot_reaction`.
 */

let b: CopilotBench
let memberId = ''
const direct_ = () => `directo:${memberId}`
const direct = (text: string) => b.msg(b.A, { phone: LAURA, isGroup: false, text })
const ref101 = (req: CopilotRunRequest) =>
  String(req.properties.find((p) => p.title === 'Apto 101')?.ref)

type Msg = Extract<CopilotHistoryEntry, { type: 'message' }>
const threadOf = async (chat: string) =>
  copilotHistoryPageSchema.parse(
    (await b.A.client.get(`/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(chat)}`))
      .body.data,
  )

beforeAll(async () => {
  b = await copilotBench()
  memberId = (await addMember(b.A.client, { name: 'Laura', phone: LAURA, canEdit: true })).id
  await b.t.admin`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state)
    values (${b.A.tenantId}, 'Apto 101', 'apartment', 'sale', 300000000, 'Chía', 'Cundinamarca')`
})
afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('Texto real en el historial, nota corta solo para la IA', () => {
  it('«datos clave»: guarda la ficha enviada; la nota corta queda como memoria', async () => {
    b.copilot.reply = (req) => ({
      intent: 'query',
      ops: [{ action: 'property_details', params: { property: ref101(req) } }],
    })
    await b.receive(direct('¿qué tiene el 101?'))
    const sent = b.said(LAURA).at(-1) ?? ''
    expect(sent.length).toBeGreaterThan(20)
    const [row] = await b.t.admin<{ text: string; memory_text: string | null }[]>`
      select text, memory_text from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' order by created_at desc limit 1`
    expect(row?.text).toBe(sent)
    expect(row?.text).not.toContain('(Le')
    expect(row?.memory_text).toBe('(Le di los datos clave de Apto 101.)')
  })

  it('la Bandeja y la auditoría ven el texto enviado, no la nota', async () => {
    const page = await threadOf(direct_())
    const out = page.items.filter((e): e is Msg => e.type === 'message' && e.direction === 'out')
    expect(out.some((m) => m.text?.includes('Apto 101') && !m.text.startsWith('(Le'))).toBe(true)
    expect(out.every((m) => !m.text?.startsWith('(Le di'))).toBe(true)
  })

  it('a la IA viaja la nota corta (no la ficha entera) en el siguiente turno', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'ok' })
    await b.receive(direct('gracias'))
    const history = b.copilot.runs.at(-1)?.history ?? []
    expect(history.some((h) => h.text === '(Le di los datos clave de Apto 101.)')).toBe(true)
    expect(history.every((h) => h.text.length < 200)).toBe(true)
  })

  it('una respuesta sin nota corta usa su propio texto como memoria', async () => {
    b.copilot.reply = () => ({ intent: 'answer', text: 'Con gusto' })
    await b.receive(direct('hola otra vez'))
    const [row] = await b.t.admin<{ text: string; memory_text: string | null }[]>`
      select text, memory_text from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' and text = 'Con gusto'`
    expect(row).toEqual({ text: 'Con gusto', memory_text: null })
  })
})

describe('Retención de 90 días de las notas de voz del copiloto', () => {
  const voice = (url: string, extra: Record<string, unknown> = {}) =>
    b.t.admin.json({ type: 'voice', url, mime: 'audio/ogg', size: 3, ...extra } as never)
  const put = async (key: string) =>
    (await b.t.deps.storage.put(key, new Uint8Array([1, 2, 3]), 'audio/ogg')).url
  const exists = async (url: string) => {
    const key = b.t.deps.storage.keyFromUrl(url)
    return key ? (await b.t.deps.storage.stat(key)) !== null : false
  }
  async function insert(daysAgo: number, url: string, text = 'quiero ver el 101') {
    const [r] = await b.t.admin<{ id: string }[]>`
      insert into public.copilot_messages (tenant_id, chat, member_id, direction, text, attachment, status, created_at)
      values (${b.A.tenantId}, ${direct_()}, ${memberId}, 'in', ${text}, ${voice(url)}, 'handled',
              now() - make_interval(days => ${daysAgo}))
      returning id`
    return r?.id ?? ''
  }
  const rowOf = async (id: string) =>
    (
      await b.t.admin<{ text: string; attachment: Record<string, unknown> }[]>`
        select text, attachment from public.copilot_messages where id = ${id}`
    )[0]

  it('vencida: borra el archivo y su AAC, marca el adjunto y conserva la transcripción', async () => {
    const key = `${b.A.tenantId}/whatsapp/viejo.ogg`
    const url = await put(key)
    const play = await put(`${b.A.tenantId}/whatsapp/viejo-play.m4a`)
    const id = await insert(91, url)
    const res = await purgeExpiredCopilotVoice(b.t.deps)
    expect(res.expired).toBeGreaterThanOrEqual(1)
    expect(await exists(url)).toBe(false)
    expect(await exists(play)).toBe(false)
    const row = await rowOf(id)
    expect(row?.text).toBe('quiero ver el 101')
    expect(row?.attachment).toMatchObject({
      type: 'voice',
      url: '',
      expired: true,
      mime: 'audio/ogg',
    })
    // Idempotente.
    expect((await purgeExpiredCopilotVoice(b.t.deps)).failed).toBe(0)
  })

  it('reciente (89 días): no se toca', async () => {
    const url = await put(`${b.A.tenantId}/whatsapp/reciente.ogg`)
    const id = await insert(89, url)
    await purgeExpiredCopilotVoice(b.t.deps)
    expect(await exists(url)).toBe(true)
    expect((await rowOf(id))?.attachment).not.toHaveProperty('expired')
  })

  it('un archivo fuera de la carpeta del tenant nunca se borra', async () => {
    const foreign = await put('otra-inmobiliaria/whatsapp/ajeno.ogg')
    await insert(120, foreign)
    await purgeExpiredCopilotVoice(b.t.deps)
    expect(await exists(foreign)).toBe(true)
  })

  it('la Bandeja › Copiloto muestra «vencido» con la transcripción', async () => {
    const page = await threadOf(direct_())
    const old = page.items.find(
      (e): e is Msg => e.type === 'message' && e.kind === 'voice' && e.media?.expired === true,
    )
    expect(old?.text).toBe('quiero ver el 101')
    expect(old?.media?.url).toBe('')
  })

  it('los roles de la aplicación siguen sin poder modificar la bitácora', async () => {
    await expect(
      b.t.admin`update public.copilot_messages set text = 'x' where tenant_id = ${b.A.tenantId}`,
    ).rejects.toThrow()
  })
})

describe('Versión AAC de las notas de voz (Safari/iOS)', () => {
  const voiceMsg = (id: string) =>
    b.msg(b.A, {
      phone: LAURA,
      isGroup: false,
      type: 'audio',
      text: '',
      mediaRef: { id, mimeType: 'audio/ogg; codecs=opus' },
    })
  const voiceInThread = async () =>
    (await threadOf(direct_())).items.filter(
      (e): e is Msg =>
        e.type === 'message' && e.kind === 'voice' && e.media?.transcript === 'audio transcrito',
    )

  it('al recibir la nota se encola la versión AAC con la clave del audio guardado', async () => {
    b.t.queue.clear()
    b.copilot.reply = () => ({ intent: 'answer', text: 'Listo' })
    await b.receive(voiceMsg('T211-AUD-1'))
    const job = b.t.queue.pending.find((j) => j.name === MEDIA_JOB_NAMES.message)
    expect(job?.data).toMatchObject({ tenantId: b.A.tenantId })
    expect(String(job?.data.key)).toMatch(new RegExp(`^${b.A.tenantId}/whatsapp/`))
  })

  it('sin la AAC todavía: solo el original; con la AAC generada: playUrl', async () => {
    const [voice] = await voiceInThread()
    expect(voice?.media?.playUrl ?? null).toBeNull()
    const [row] = await b.t.admin<{ url: string }[]>`
      select attachment ->> 'url' as url from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and attachment ->> 'type' = 'voice'
        and text = 'audio transcrito'
      order by created_at desc limit 1`
    const key = b.t.deps.storage.keyFromUrl(row?.url ?? '') ?? ''
    // Lo que deja el servicio `media`: <original>-play.m4a al lado del audio.
    await b.t.deps.storage.put(
      key.replace(/\.[^.]+$/, '-play.m4a'),
      new Uint8Array([9, 9]),
      'audio/mp4',
    )
    const after = (await voiceInThread())[0]
    expect(after?.media?.playUrl).toMatch(/-play\.m4a\?exp=\d+&sig=/)
    expect(after?.media?.url).toMatch(/\.ogg|\.bin|\.[a-z0-9]+\?exp=/)
  })
})

describe('La reacción deja su traza', () => {
  it('👍 sobre el resumen: paso copilot_reaction con su resultado, visible en la Bandeja', async () => {
    const rx = copilotReactions(b, {
      secret: 'secreto-webhook',
      token: 'token-instancia',
    })
    await rx.signWebhook()
    b.copilot.reply = (req) => ({
      intent: 'actions',
      ops: [
        { action: 'edit_property', params: { property: ref101(req), changes: { bedrooms: 3 } } },
      ],
    })
    await b.receive(direct('ponle 3 habitaciones al 101'))
    const [p] = await b.t.admin<{ summary_message_id: string }[]>`
      select summary_message_id from public.copilot_actions
      where tenant_id = ${b.A.tenantId} and status = 'pending' limit 1`
    await rx.webhook(
      rx.reaction({ target: p?.summary_message_id ?? '', emoji: '👍', group: false }),
    )
    const [trace] = await b.t.admin<
      { trace: { steps: { step: string; details: Record<string, unknown> }[] } }[]
    >`
      select trace from public.copilot_turn_traces
      where tenant_id = ${b.A.tenantId} and kind = 'turn'
        and trace::text like '%copilot_reaction%'`
    const step = trace?.trace.steps.find((s) => s.step === 'copilot_reaction')
    expect(step?.details).toMatchObject({ vote: 'yes', result: 'applied', chat: 'directo' })
    const page = await threadOf(direct_())
    const withTrace = page.items.find(
      (e): e is Msg =>
        e.type === 'message' &&
        e.text === '👍' &&
        Boolean(e.trace?.steps.some((s) => s.tool.startsWith('Confirmó con una reacción'))),
    )
    expect(withTrace?.trace?.steps.find((s) => s.tool.startsWith('Confirmó'))?.summary).toContain(
      'se aplicaron los cambios',
    )
  })
})

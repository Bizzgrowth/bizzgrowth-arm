import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { JOB_NAMES, MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import { reelOutputKey } from '../../../src/media-worker/reel/plan'
import { messageView } from '../../../src/modules/copilot/history-media'
import {
  addMember,
  type CopilotBench,
  copilotBench,
  GROUP_A,
  GROUP_B,
  STRANGER,
} from '../../support/copilot'
import { propertyWithPhotos, queryOp, refOf, setImagesConfig } from '../../support/copilot-images'
import { cleanupTestData } from '../../support/int-app'

/*
 * «Hazme un video del Mirador»: la consulta `make_video` ENCOLA el trabajo del servicio
 * `media` con las fotos (portada primero o las pedidas) y los datos REALES de la ficha, responde
 * «Lo estoy armando» sin SÍ (no cambia nada) y, cuando `media` avisa por `copilot-video-done`, el
 * video llega al MISMO chat. Tope diario por inmobiliaria (los que no salen no cuentan), solo para
 * personas del equipo, cada inmobiliaria con lo suyo, y lo que `media` nunca avisó se vence.
 */

let b: CopilotBench
let apto = { id: '', urls: [] as string[] }
const SOLO_CONSULTA = '+573001110061'

const lastSaid = (to = GROUP_A) => b.said(to).at(-1) ?? ''
const reelJobs = () => b.t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.copilotVideo)
const video = (
  params: (req: Parameters<typeof refOf>[0]) => Record<string, unknown> = () => ({}),
) => queryOp('make_video', (req) => ({ property: refOf(req, 'Apto 101'), ...params(req) }))
const rows = () =>
  b.t.admin<{ id: string; status: string; error: string | null; message_id: string | null }[]>`
    select id, status, error, message_id from public.copilot_videos
    where tenant_id = ${b.A.tenantId} order by created_at`

async function done(data: Record<string, unknown>) {
  await b.t.deps.integrations.queue.send(JOB_NAMES.copilotVideoDone, data)
  await b.t.queue.runAll((n) => n === JOB_NAMES.copilotVideoDone)
}

beforeAll(async () => {
  b = await copilotBench()
  await addMember(b.A.client, { name: 'Laura Gómez', phone: '+573001110001', canEdit: true })
  await addMember(b.A.client, { name: 'Solo consulta', phone: SOLO_CONSULTA, canEdit: false })
  await addMember(b.B.client, { name: 'Laura B', phone: '+573001110001', canEdit: true })
  apto = await propertyWithPhotos(b, b.A.tenantId, 'Apto 101', 10)
  await b.t.admin`update public.properties set zone = 'Chapinero', city = 'Bogotá', bedrooms = 3,
    bathrooms = 2, total_area = 85, parking_spots = 1 where id = ${apto.id}`
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.t.queue.clear()
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_videos`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await setImagesConfig(b.A.client, { enabled: false, videoDaily: 10 })
})

describe('hazme un video', () => {
  it('encola el trabajo con la portada primero (hasta 8) y los datos reales; responde sin SÍ', async () => {
    b.copilot.reply = video()
    // «Solo consultar» también: no cambia nada. Las imágenes con IA apagadas no lo frenan.
    await b.receive(
      b.mention(b.A, 'hazme un video del 101 para mi estado', { phone: SOLO_CONSULTA }),
    )
    expect(lastSaid()).toContain('Lo estoy armando')
    expect(lastSaid()).toContain('8 fotos')
    const [job] = reelJobs()
    expect(reelJobs()).toHaveLength(1)
    const data = job?.data as Record<string, unknown> & { texts: Record<string, string> }
    expect(data.tenantId).toBe(b.A.tenantId)
    expect(data.photos).toEqual(apto.urls.slice(0, 8).map((u) => b.t.deps.storage.keyFromUrl(u)))
    expect(data.texts).toMatchObject({
      kicker: 'En venta · Apartamento',
      title: 'Apto 101',
      price: '$300.000.000',
      zone: 'Chapinero · Bogotá',
      facts: '3 hab. · 2 baños · 85 m² · 1 parq.',
      highlight: null,
    })
    // El trabajo NO lleva el chat ni teléfonos (el servicio `media` abre archivos no confiables).
    expect(JSON.stringify(data)).not.toContain(GROUP_A)
    const [row] = await rows()
    expect(row?.status).toBe('queued')
    expect(data.output).toBe(reelOutputKey(b.A.tenantId, row?.id ?? ''))
    expect(
      await b.t.admin`select 1 from public.copilot_actions where tenant_id = ${b.A.tenantId}
      and status = 'pending'`,
    ).toHaveLength(0)
  })

  it('las fotos y la duración que pide la persona (y el texto destacado tal cual)', async () => {
    b.copilot.reply = video(() => ({ photos: [1, 3, 7, 99], seconds: 60, highlight: '¡Estrena!' }))
    await b.receive(b.mention(b.A, 'video del 101 con la 1, 3 y 7, de un minuto, ponle ¡Estrena!'))
    const data = reelJobs()[0]?.data as Record<string, unknown> & { texts: Record<string, string> }
    expect(data.photos).toEqual(
      [0, 2, 6].map((i) => b.t.deps.storage.keyFromUrl(apto.urls[i] ?? '')),
    )
    expect(data.seconds).toBe(30)
    expect(data.texts.highlight).toBe('¡Estrena!')
    expect(lastSaid()).toContain('lo hago de 30 s')
  })

  it('fotos que no existen: pregunta cuáles, sin encolar nada', async () => {
    b.copilot.reply = video(() => ({ photos: [40, 41] }))
    await b.receive(b.mention(b.A, 'video del 101 con la 40 y la 41'))
    expect(lastSaid()).toContain('tiene 10 foto(s)')
    expect(reelJobs()).toHaveLength(0)
  })

  it('un apartamento vendido no se promociona', async () => {
    await b.t.admin`update public.properties set status = 'sold' where id = ${apto.id}`
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    expect(lastSaid()).toContain('está vendida')
    expect(reelJobs()).toHaveLength(0)
    await b.t.admin`update public.properties set status = 'active' where id = ${apto.id}`
  })
})

describe('entrega al mismo chat', () => {
  it('el video listo llega al chat del pedido con su pie; repetir el aviso no lo duplica', async () => {
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    const data = reelJobs()[0]?.data as { videoId: string; output: string }
    await b.t.deps.storage.put(
      data.output,
      new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]),
      'video/mp4',
    )
    b.provider.clear()
    const ok = {
      videoId: data.videoId,
      tenantId: b.A.tenantId,
      ok: true,
      sizeBytes: 8,
      durationMs: 22_000,
    }
    await done(ok)
    await done(ok)
    const sent = b.provider.sent.filter((s) => s.kind === 'media')
    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe(GROUP_A)
    expect(sent[0]?.media).toMatchObject({ type: 'video', mimeType: 'video/mp4' })
    expect(sent[0]?.media?.caption).toContain('Laura, aquí está el video de Apto 101 (22 s)')
    const [row] = await rows()
    expect(row?.status).toBe('sent')
    // queda como burbuja de VIDEO en Bandeja › Copiloto; la IA lo recuerda por la memoria.
    const [msg] = await b.t.admin<
      { text: string | null; memory_text: string; attachment: Record<string, unknown> }[]
    >`select text, memory_text, attachment from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and direction = 'out' and memory_text like '%listo para tu estado%'`
    expect(msg?.text).toBeNull()
    expect(msg?.memory_text).toContain('🎬 Laura, aquí está el video')
    expect(msg?.attachment).toMatchObject({ type: 'video' })
    expect(String(msg?.attachment.url)).toContain('/whatsapp/copilot-videos/')
    const view = messageView(
      { media: null, attachment: msg?.attachment, text: null },
      { saved: new Map(), byUrl: new Map() },
    )
    expect(view.kind).toBe('video')
    expect(view.media).toMatchObject({ mime: 'video/mp4', voice: false })
    expect(view.media?.caption).toContain('listo para tu estado')
  })

  it('si no salió: lo dice claro y no cuenta para el tope', async () => {
    await setImagesConfig(b.A.client, { enabled: false, videoDaily: 1 })
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    const data = reelJobs()[0]?.data as { videoId: string }
    await done({
      videoId: data.videoId,
      tenantId: b.A.tenantId,
      ok: false,
      error: 'No pude leer las fotos de la publicación para armar el video.',
    })
    expect(lastSaid()).toContain('no salió. No pude leer las fotos')
    expect(lastSaid()).toContain('No se descontó de tu cupo')
    expect((await rows())[0]?.status).toBe('failed')
    // El que falló no cuenta: se puede pedir otro aunque el tope sea 1.
    b.t.queue.clear()
    await b.receive(b.mention(b.A, 'otra vez el video del 101'))
    expect(reelJobs()).toHaveLength(1)
    // Y con ese en curso, el tope ya no deja un tercero (otra persona del equipo).
    await b.receive(b.mention(b.A, 'hazme un video del 101', { phone: SOLO_CONSULTA }))
    expect(lastSaid()).toContain('tope de videos por hoy (1 en 24 h)')
    expect(reelJobs()).toHaveLength(1)
  })

  it('repetir el pedido mientras se arma no encola otro', async () => {
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    await b.receive(b.mention(b.A, '¿y el video del 101?'))
    expect(lastSaid()).toContain('Ya estoy armando el video')
    expect(reelJobs()).toHaveLength(1)
  })

  it('lo que `media` nunca avisó se vence a los 15 minutos con un aviso', async () => {
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    b.clock.set(new Date(b.clock.now().getTime() + 16 * 60_000))
    await b.t.deps.integrations.queue.send(JOB_NAMES.copilotPhotoResults, {})
    await b.t.queue.runAll((n) => n === JOB_NAMES.copilotPhotoResults)
    expect((await rows())[0]).toMatchObject({ status: 'failed' })
    expect(lastSaid()).toContain('El servicio de video tardó demasiado')
  })
})

describe('permisos y aislamiento', () => {
  it('quien no es del equipo no recibe nada ni encola videos', async () => {
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101', { phone: STRANGER }))
    expect(reelJobs()).toHaveLength(0)
    expect(b.said(GROUP_A)).toHaveLength(0)
  })

  it('otra inmobiliaria no puede hacer videos de lo ajeno (no lo encuentra)', async () => {
    b.copilot.reply = queryOp('make_video', () => ({ property: 'P1', property_id: apto.id }))
    await b.receive(b.mention(b.B, 'hazme un video del 101'))
    expect(lastSaid(GROUP_B)).toContain('No lo encontré')
    expect(reelJobs()).toHaveLength(0)
    const [n] = await b.t.admin<
      { n: number }[]
    >`select count(*)::int as n from public.copilot_videos`
    expect(n?.n).toBe(0)
  })

  it('el aviso de otra inmobiliaria no entrega el video de esta', async () => {
    b.copilot.reply = video()
    await b.receive(b.mention(b.A, 'hazme un video del 101'))
    const data = reelJobs()[0]?.data as { videoId: string }
    b.provider.clear()
    await done({ videoId: data.videoId, tenantId: b.B.tenantId, ok: true })
    expect(b.provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    expect((await rows())[0]?.status).toBe('queued')
  })
})

import type { AiAlertTarget } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GROUP_A, GROUP_B, LAURA } from '../../support/copilot'
import {
  actionOp,
  type ImagesBench,
  imageMember,
  imagesBench,
  propertyWithPhotos,
  queryOp,
  refOf,
  setImagesConfig,
} from '../../support/copilot-images'
import type { Client } from '../../support/int-app'
import { cleanupTestData } from '../../support/int-app'

/*
 * ENVIAR una vista previa (o una foto de una publicación) a OTRO destino del equipo ya
 * registrado (grupos y celulares de los avisos): propuesta + SÍ de la misma persona, nivel de
 * cambios, solo destinos de ESTA inmobiliaria (nunca un número libre), auditoría «desde WhatsApp por
 * <persona>» y la IA recibe solo los NOMBRES de los destinos.
 */

let b: ImagesBench
let apto = { id: '', urls: [] as string[] }
const MARKETING = '120363000000000777@g.us'
const SOLO_CONSULTA = '+573001110051'

const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
const sentTo = (to: string) => b.provider.sent.filter((s) => s.kind === 'media' && s.to === to)
const editPhoto = (photo: number) =>
  queryOp('edit_image', (req) => ({
    property: refOf(req, 'Apto 101'),
    photo,
    instruction: 'más luz',
  }))
const send = (params: Record<string, unknown>) => actionOp('send_image_to_team', () => params)

async function addTarget(client: Client, body: Record<string, unknown>) {
  const res = await client.post<AiAlertTarget>('/v1/tenant/ai-alerts/targets', body)
  if (res.status !== 201) throw new Error(JSON.stringify(res.body))
  return res.body.data
}

beforeAll(async () => {
  b = await imagesBench()
  await imageMember(b.A.client, { name: 'Laura', phone: LAURA })
  await imageMember(b.A.client, { name: 'Solo consulta', phone: SOLO_CONSULTA, canEdit: false })
  await setImagesConfig(b.A.client, {})
  await addTarget(b.A.client, {
    kind: 'group',
    value: MARKETING,
    label: 'Automatizaciones y marketing',
    topics: ['appointments'],
  })
  // Un destino de OTRA inmobiliaria con nombre propio: nunca se ofrece ni se usa desde A.
  await addTarget(b.B.client, {
    kind: 'group',
    value: '120363000000000888@g.us',
    label: 'Gerencia B',
    topics: ['appointments'],
  })
  // Un correo no recibe imágenes de WhatsApp: no es destino.
  await addTarget(b.A.client, {
    kind: 'email',
    value: 'avisos@example.com',
    label: 'Correo avisos',
  })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.calls.generate.splice(0)
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_image_events where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_images where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.properties where tenant_id = ${b.A.tenantId}`
  apto = await propertyWithPhotos(b, b.A.tenantId, 'Apto 101', 3)
})

async function previewOf2() {
  b.copilot.reply = editPhoto(2)
  await b.receive(b.mention(b.A, 'retoca la 2 del 101'))
  expect(b.calls.generate).toHaveLength(1)
}

describe('enviar una imagen a otro destino del equipo', () => {
  it('la IA recibe solo los NOMBRES de los destinos válidos y la capacidad', async () => {
    await previewOf2()
    const req = b.copilot.runs.at(-1)
    expect(req?.team_destinations).toEqual(['Equipo', 'Automatizaciones y marketing'])
    expect(JSON.stringify(req?.team_destinations)).not.toContain('@g.us')
    expect(req?.capabilities.map((c) => c.name)).toContain('send_image_to_team')
    expect(req?.features?.join('\n')).toContain('send_image_to_team): DISPONIBLE')
  })

  it('con SÍ envía la vista previa al destino correcto; sin SÍ, nada; auditado', async () => {
    await previewOf2()
    b.copilot.reply = send({ target: 'Automatizaciones y marketing', caption: 'Para el post' })
    await b.receive(b.mention(b.A, '¿la puedes enviar al grupo de automatizaciones y marketing?'))
    expect(lastSaid()).toContain('Enviar la vista previa 1')
    expect(lastSaid()).toContain('Automatizaciones y marketing')
    expect(lastSaid()).not.toContain(MARKETING)
    expect(sentTo(MARKETING)).toHaveLength(0)
    await b.yes(b.A)
    const [out] = sentTo(MARKETING)
    expect(out?.media?.type).toBe('image')
    expect(String(out?.media?.url)).toContain('copilot-images')
    expect(String(out?.media?.caption)).toContain('Para el post')
    expect(String(out?.media?.caption)).toContain('Enviada por Laura')
    expect(lastSaid()).toContain('Envié la vista previa 1')
    const [aud] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_image.sent_to_team'`
    expect(aud?.diff).toMatchObject({
      destination: 'Automatizaciones y marketing',
      kind: 'group',
      via: 'whatsapp_copilot',
    })
    expect(String(aud?.diff.viaWhatsapp)).toContain('desde WhatsApp por Laura')
  })

  it('con NO no envía nada', async () => {
    await previewOf2()
    b.copilot.reply = send({ target: 'Automatizaciones y marketing' })
    await b.receive(b.mention(b.A, 'mándala al de marketing'))
    await b.yes(b.A, { text: 'no' })
    expect(sentTo(MARKETING)).toHaveLength(0)
  })

  it('una foto de la publicación también se puede enviar (por número)', async () => {
    b.copilot.reply = actionOp('send_image_to_team', (req) => ({
      target: 'automatizaciones y marketing',
      property: refOf(req, 'Apto 101'),
      photo: 3,
    }))
    await b.receive(b.mention(b.A, 'manda la foto 3 del 101 al grupo de marketing'))
    expect(lastSaid()).toContain('la foto 3 de')
    // el grupo de marketing también usa el copiloto (ya tiene historial).
    await b.t.su`
      insert into public.copilot_messages
        (tenant_id, chat, channel_id, direction, member_id, text, status, created_at)
      select tenant_id, ${MARKETING}, channel_id, direction, member_id, 'hola', status, created_at
        from public.copilot_messages where tenant_id = ${b.A.tenantId} and chat = ${GROUP_A}
       order by created_at limit 1`
    await b.yes(b.A)
    expect(sentTo(MARKETING).map((s) => s.media?.url)).toEqual([apto.urls[2]])
    const rows = await b.t.admin<{ attachment: Record<string, unknown>; memory_text: string }[]>`
      select attachment, memory_text from public.copilot_messages
       where tenant_id = ${b.A.tenantId} and chat = ${MARKETING} and direction = 'out'
         and attachment is not null`
    expect(rows).toHaveLength(1)
    expect(rows[0]?.attachment).toMatchObject({
      type: 'image',
      url: apto.urls[2],
      propertyId: apto.id,
    })
    expect(rows[0]?.memory_text).toContain('Laura envió aquí la foto 3')
  })

  it('Un grupo que NO usa el copiloto no se vuelve chat del copiloto', async () => {
    await previewOf2()
    b.copilot.reply = send({ target: 'Automatizaciones y marketing' })
    await b.receive(b.mention(b.A, 'mándala al de marketing'))
    await b.yes(b.A)
    expect(sentTo(MARKETING)).toHaveLength(1)
    const rows = await b.t.admin`
      select 1 from public.copilot_messages where tenant_id = ${b.A.tenantId} and chat = ${MARKETING}`
    expect(rows).toHaveLength(0)
  })

  it('destino no registrado → pregunta con la lista de nombres (sin números) y se elige', async () => {
    await previewOf2()
    b.copilot.reply = send({ target: 'Clientes VIP' })
    await b.receive(b.mention(b.A, 'envíala a clientes vip'))
    const ask = lastSaid()
    expect(ask).toContain('Ese destino no está registrado')
    expect(ask).toContain('1) Equipo')
    expect(ask).toContain('2) Automatizaciones y marketing')
    expect(ask).not.toMatch(/\d{6,}/)
    expect(ask).not.toContain('Correo avisos')
    expect(b.provider.sent.filter((s) => s.kind === 'media' && s.to !== GROUP_A)).toHaveLength(0)
    await b.receive(b.mention(b.A, '2'))
    expect(lastSaid()).toContain('Enviar la vista previa 1')
    await b.yes(b.A)
    expect(sentTo(MARKETING)).toHaveLength(1)
  })

  it('un destino de OTRA inmobiliaria no existe para esta', async () => {
    await previewOf2()
    b.copilot.reply = send({ target: 'Gerencia B' })
    await b.receive(b.mention(b.A, 'mándala a gerencia b'))
    expect(lastSaid()).toContain('Ese destino no está registrado')
    expect(lastSaid()).not.toContain('Gerencia B')
    await b.yes(b.A)
    expect(b.provider.sent.filter((s) => s.kind === 'media' && s.to !== GROUP_A)).toHaveLength(0)
    expect(sentTo(GROUP_B)).toHaveLength(0)
  })

  it('sin nivel de cambios: no se ofrece ni se propone', async () => {
    b.copilot.reply = send({ target: 'Automatizaciones y marketing', preview: 1 })
    await b.receive(b.mention(b.A, 'mándala a marketing', { phone: SOLO_CONSULTA }))
    expect(lastSaid()).toContain('Tú puedes consultar')
    const req = b.copilot.runs.at(-1)
    expect(req?.capabilities.map((c) => c.name)).not.toContain('send_image_to_team')
    expect(req?.team_destinations).toEqual([])
    await b.yes(b.A, { phone: SOLO_CONSULTA })
    expect(sentTo(MARKETING)).toHaveLength(0)
  })
})

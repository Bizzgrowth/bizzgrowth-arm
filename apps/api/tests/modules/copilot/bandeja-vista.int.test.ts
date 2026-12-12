import {
  type CopilotHistoryEntry,
  type CopilotHistoryList,
  type CopilotHistoryPage,
  copilotHistoryListSchema,
  copilotHistoryPageSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { type Client, cleanupTestData, type IntApp } from '../../support/int-app'
import { addMember as addTeamUser } from '../users/team.test-helper'

/*
 * La Bandeja › Copiloto se ve COMO UN CHAT (queja del dueño: «no se muestran las fotos, ni la
 * persona, ni nada») y con la TRAZA DE LA IA de cada pedido (regla E5). Flujo real por el pipeline:
 * foto con el pedido → propuesta → SÍ (la foto queda en el apartamento y se ve), «muéstrame la 1»
 * (foto enviada), respuesta inválida de la IA con reintento, una persona sin permisos (descarte del
 * filtro), un desconocido (sin texto ni traza) y una nota de voz por chat directo (audio PRIVADO
 * firmado + transcripción). Solo administradores de esa inmobiliaria.
 */

let b: CopilotBench
let agent: Client
let propId = ''
let lauraId = ''
const PHOTO_URL = '/media/seed/apto-406-sala.webp'
const pRef = (req: CopilotRunRequest) =>
  String(req.properties.find((p) => p.title === 'Apto 406')?.ref)

type Msg = Extract<CopilotHistoryEntry, { type: 'message' }>
type Proposal = Extract<CopilotHistoryEntry, { type: 'proposal' }>

const thread = async (c: Client, chat: string) =>
  c.get<CopilotHistoryPage>(`/v1/tenant/copilot/history/thread?chat=${encodeURIComponent(chat)}`)
const page = async (chat: string) =>
  copilotHistoryPageSchema.parse((await thread(b.A.client, chat)).body.data)

beforeAll(async () => {
  b = await copilotBench()
  const laura = await addMember(b.A.client, {
    name: 'Laura',
    phone: LAURA,
    canEdit: true,
    userId: b.A.userId,
  })
  lauraId = laura.id
  const ana = await addMember(b.A.client, { name: 'Ana', phone: ANA })
  await b.A.client.patch(`/v1/tenant/copilot/members/${ana.id}`, { canQuery: false })
  agent = (await addTeamUser(b.t as unknown as IntApp, b.A.client, 'agent')).client
  const [p] = await b.t.admin<{ id: string }[]>`
    insert into public.properties (tenant_id, title, property_type, operation_type, price, city, state, images)
    values (${b.A.tenantId}, 'Apto 406', 'apartment', 'sale', 400000000, 'Chía', 'Cundinamarca',
      array[${PHOTO_URL}])
    returning id`
  propId = p?.id ?? ''

  // 1. Foto CON el pedido → propuesta → SÍ: la foto queda en el apartamento.
  b.copilot.reply = (req) => ({
    intent: 'actions',
    ops: [{ action: 'add_photos', params: { property: pRef(req) } }],
  })
  await b.receive(
    b.mention(b.A, 'agrega esta foto al 406', {
      type: 'image',
      mediaRef: { id: 'T207-IMG-1', mimeType: 'image/jpeg' },
    }),
  )
  await b.yes(b.A)
  // 2. «Muéstrame la 1»: el copiloto envía la foto del apartamento.
  b.copilot.reply = (req) => ({ intent: 'show_photos', property: pRef(req), photos: [1] })
  await b.receive(b.mention(b.A, 'muéstrame la 1 del 406'))
  // 3. La IA no da una respuesta válida ni tras reintentar.
  b.copilot.reply = () => ({
    intent: null,
    error: 'invalid',
    invalid_reason: 'unknown_ref',
    retries: 1,
  })
  await b.receive(b.mention(b.A, 'cámbiale eso al otro'))
  // 4. Persona reconocida SIN permisos: el filtro la descarta (solo queda su traza).
  await b.receive(b.mention(b.A, 'hola', { phone: ANA }))
  // 5. Desconocido: intento ignorado, sin texto ni traza.
  await b.receive(b.mention(b.A, 'dame los datos', { phone: STRANGER }))
  // 6. Nota de voz por el chat directo.
  b.copilot.reply = () => ({ intent: 'answer', text: 'Listo' })
  await b.receive(
    b.msg(b.A, {
      isGroup: false,
      type: 'audio',
      text: '',
      mediaRef: { id: 'T207-AUD-1', mimeType: 'audio/ogg; codecs=opus' },
    }),
  )
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

describe('lista y cabecera', () => {
  it('el chat directo trae a la persona (celular enmascarado, nivel, usuario, conectada) y el tipo de lo último', async () => {
    const res = await b.A.client.get<CopilotHistoryList>('/v1/tenant/copilot/history')
    const { items } = copilotHistoryListSchema.parse(res.body.data)
    const direct = items.find((c) => c.kind === 'direct')
    expect(direct?.person).toMatchObject({
      memberId: lauraId,
      name: 'Laura',
      level: 'edit',
      status: 'authorized',
      connected: true,
    })
    expect(direct?.person?.phone).toMatch(/^\+57•+\d{2}$/)
    expect(direct?.person?.phone).not.toContain(LAURA.slice(3, 9))
    expect(direct?.person?.user?.name).toBeTruthy()
    // Lo último del directo: la nota de voz o la respuesta (el reloj de prueba les da la misma hora).
    expect(['voice', 'text']).toContain(direct?.lastKind)
    const group = items.find((c) => c.chat === GROUP_A)
    expect(group?.person).toBeNull()
  })
})

describe('hilo del grupo', () => {
  it('la foto del pedido se ve: guardada en el apartamento con su enlace', async () => {
    const p = await page(GROUP_A)
    const photo = p.items.find(
      (e): e is Msg => e.type === 'message' && e.kind === 'image' && e.direction === 'in',
    )
    expect(photo).toMatchObject({ photo: 'saved', property: { id: propId, title: 'Apto 406' } })
    expect(photo?.media?.url).toMatch(/\/properties\//)
    expect(photo?.author).toMatchObject({ name: 'Laura', level: 'edit' })
  })

  it('la propuesta es una tarjeta: operación, apartamento, foto guardada y quién confirmó', async () => {
    const p = await page(GROUP_A)
    const prop = p.items.find((e): e is Proposal => e.type === 'proposal' && e.state === 'applied')
    expect(prop?.ops[0]).toMatchObject({
      kind: 'add_photos',
      property: { id: propId, title: 'Apto 406' },
    })
    expect(prop?.ops[0]?.photos).toEqual([
      expect.objectContaining({ n: 1, role: 'add', state: 'saved' }),
    ])
    expect(prop?.ops[0]?.photos[0]?.url).toMatch(/\/properties\//)
    expect(prop?.confirmedBy).toBe('Laura')
    expect(prop?.confirmedAt).not.toBeNull()
    expect(prop?.author?.name).toBe('Laura')
  })

  it('la foto que envió el copiloto se ve como foto enviada del apartamento', async () => {
    const p = await page(GROUP_A)
    const sent = p.items.find(
      (e): e is Msg => e.type === 'message' && e.direction === 'out' && e.kind === 'image',
    )
    expect(sent).toMatchObject({ photo: 'sent', property: { id: propId } })
    expect(sent?.media?.url).toBe(PHOTO_URL)
    expect(sent?.media?.caption).toContain('Foto 1 de')
  })

  it('cada pedido lleva su traza: IA (modelo y tokens), intención, propuesta y aplicado', async () => {
    const p = await page(GROUP_A)
    const ask = p.items.find(
      (e): e is Msg => e.type === 'message' && e.text === 'agrega esta foto al 406',
    )
    const tools = ask?.trace?.steps.map((s) => s.tool) ?? []
    expect(tools).toEqual(
      expect.arrayContaining([
        'Consultó la IA',
        'Entendió el pedido',
        'Propuso cambios (esperan el SÍ)',
      ]),
    )
    expect(ask?.trace?.steps.find((s) => s.tool === 'Consultó la IA')?.summary).toContain('tokens')
    expect(ask?.trace?.outcome).toBe('replied')
    const yes = p.items.find((e): e is Msg => e.type === 'message' && e.text === 'sí')
    expect(yes?.trace?.steps.map((s) => s.tool)).toContain('Aplicó los cambios')
  })

  it('la respuesta inválida muestra el reintento con su motivo y el error con su código', async () => {
    const p = await page(GROUP_A)
    const bad = p.items.find(
      (e): e is Msg => e.type === 'message' && e.text === 'cámbiale eso al otro',
    )
    const steps = bad?.trace?.steps ?? []
    expect(steps.find((s) => s.tool.startsWith('Reintentó'))?.summary).toContain(
      'ai_invalid: unknown_ref',
    )
    const error = steps.find((s) => s.tool === 'Error')
    expect(error?.ok).toBe(false)
    expect(error?.summary).toContain('código ai_invalid')
    expect(bad?.trace?.reason).toContain('ai_invalid')
  })

  it('el descarte del filtro de una persona reconocida se ve suelto; el desconocido, sin texto ni traza', async () => {
    const p = await page(GROUP_A)
    const filtered = p.items.find((e) => e.type === 'trace')
    expect(filtered).toMatchObject({ type: 'trace', author: { name: 'Ana', level: 'none' } })
    if (filtered?.type === 'trace') {
      expect(filtered.trace.outcome).toBe('no_reply')
      expect(filtered.trace.steps[0]?.summary).toContain('no_permission')
    }
    const stranger = p.items.find((e): e is Msg => e.type === 'message' && e.ignored)
    expect(stranger).toMatchObject({ text: null, trace: null, author: null, media: null })
    expect(JSON.stringify(p)).not.toContain('dame los datos')
  })
})

describe('nota de voz (chat directo)', () => {
  it('audio PRIVADO firmado + transcripción + traza de la transcripción', async () => {
    const p = await page(`directo:${lauraId}`)
    const voice = p.items.find((e): e is Msg => e.type === 'message' && e.kind === 'voice')
    expect(voice?.media?.voice).toBe(true)
    expect(voice?.media?.transcript).toBe('audio transcrito')
    expect(voice?.media?.url).toMatch(/\/media\/.+\/whatsapp\/.+\?exp=\d+&sig=/)
    expect(voice?.trace?.steps.map((s) => s.tool)).toContain('Transcribió la nota de voz')
    const signed = await b.t.app.request(voice?.media?.url ?? '')
    expect(signed.status).toBe(200)
    const bare = (voice?.media?.url ?? '').split('?')[0] ?? ''
    expect((await b.t.app.request(bare)).status).toBe(404)
    // Otra inmobiliaria no puede abrir el audio ni con su sesión.
    const cross = await b.t.app.request(bare, { headers: { Cookie: b.B.client.cookie } })
    expect(cross.status).toBe(404)
  })
})

describe('permisos', () => {
  it('asesor 403; otra inmobiliaria el mismo 404 (hilo y lista vacía)', async () => {
    expect((await thread(agent, GROUP_A)).status).toBe(403)
    expect((await thread(b.B.client, GROUP_A)).status).toBe(404)
    expect((await thread(b.B.client, `directo:${lauraId}`)).status).toBe(404)
    const list = await b.B.client.get<CopilotHistoryList>('/v1/tenant/copilot/history')
    expect(list.body.data.items.find((c) => c.chat === GROUP_A)).toBeUndefined()
  })
})

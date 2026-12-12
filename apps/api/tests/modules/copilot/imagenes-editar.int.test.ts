import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ANA, GROUP_A, LAURA } from '../../support/copilot'
import {
  IMAGE_MODEL,
  type ImagesBench,
  imageMember,
  imagesBench,
  propertyWithPhotos,
  queryOp,
  refOf,
  setImageModels,
  setImagesConfig,
} from '../../support/copilot-images'
import { cleanupTestData } from '../../support/int-app'

/*
 * EDITAR imágenes con IA por el copiloto (proveedor de imagen FALSO, determinista): permisos
 * propios, interruptor, modelo de la consola, hilo de edición (citar / seguir / nombrar otra / dos
 * personas), formatos, tope diario, contenido inapropiado y engañoso, bloqueo de Google y
 * aislamiento entre inmobiliarias. Nada se guarda en la publicación sin el SÍ (imagenes-guardar).
 */

let b: ImagesBench
let apto = { id: '', urls: [] as string[] }
const SIN_PERMISO = '+573001110031'

const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
const media = () => b.provider.sent.filter((s) => s.kind === 'media' && s.to === GROUP_A)
const captions = () => media().map((s) => String(s.media?.caption ?? ''))
const previews = (tenantId = b.A.tenantId) =>
  b.t.admin<
    {
      number: number
      parent_id: string | null
      status: string
      aspect_ratio: string | null
      source_position: number | null
      member_id: string
    }[]
  >`
    select number, parent_id, status, aspect_ratio, source_position, member_id
      from public.copilot_images where tenant_id = ${tenantId} order by created_at`
const editPhoto = (photo: number, instruction: string, extra: Record<string, unknown> = {}) =>
  queryOp('edit_image', (req) => ({
    property: refOf(req, 'Apto 101'),
    photo,
    instruction,
    ...extra,
  }))
const editAgain = (instruction: string, extra: Record<string, unknown> = {}) =>
  queryOp('edit_image', () => ({ instruction, ...extra }))

beforeAll(async () => {
  b = await imagesBench()
  await imageMember(b.A.client, { name: 'Laura', phone: LAURA })
  await imageMember(b.A.client, { name: 'Ana', phone: ANA })
  await imageMember(b.A.client, { name: 'Sin permiso', phone: SIN_PERMISO, canImages: false })
  apto = await propertyWithPhotos(b, b.A.tenantId, 'Apto 101', 5)
  await setImagesConfig(b.A.client, {})
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.calls.generate.splice(0)
  b.state.blocked = false
  b.state.down = false
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_image_events where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_images where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
  await setImagesConfig(b.A.client, {})
  await setImageModels(b, [IMAGE_MODEL])
})

describe('permisos, interruptor y modelo (sin llamar a la IA de imágenes)', () => {
  it('sin el permiso propio «Crear y editar imágenes» se rechaza sin costo', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101', { phone: SIN_PERMISO }))
    expect(lastSaid()).toContain('No tienes permiso para crear o editar imágenes')
    expect(b.calls.generate).toHaveLength(0)
  })

  it('con el interruptor apagado o sin «Modelo para imágenes» en la consola, no genera', async () => {
    await setImagesConfig(b.A.client, { enabled: false })
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    expect(lastSaid()).toContain('apagadas')
    await setImagesConfig(b.A.client, {})
    await setImageModels(b, [])
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    expect(lastSaid()).toContain('Falta configurar el «Modelo para imágenes»')
    expect(b.calls.generate).toHaveLength(0)
  })
})

describe('hilo de edición', () => {
  it('edita la foto 3 (conserva su formato), envía la vista previa y registra el consumo', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101, más luz'))
    expect(b.calls.generate).toHaveLength(1)
    const req = b.calls.generate[0]
    expect(req?.mode).toBe('edit')
    expect(req?.aspect_ratio).toBeNull()
    expect(req?.image_models?.models).toEqual([IMAGE_MODEL])
    expect(captions()[0]).toContain('Vista previa 1 · 4:3 · 1200×896')
    expect(captions()[0]).toContain('de la foto 3 de')
    // UN solo mensaje: la imagen con todo en el pie (sin un texto aparte que lo repita).
    expect(captions()[0]).toContain('reemplaza la foto N')
    expect(b.said(GROUP_A).some((t) => t.includes('Vista previa'))).toBe(false)
    const [usage] = await b.t.admin<{ model: string }[]>`
      select model from public.ai_usage_turns where tenant_id = ${b.A.tenantId} and model = ${IMAGE_MODEL}`
    expect(usage?.model).toBe(IMAGE_MODEL)
    const [p] = await b.t.admin<
      { images: string[] }[]
    >`select images from public.properties where id = ${apto.id}`
    expect(p?.images).toEqual(apto.urls)
  })

  it('lo que dice la IA va en el pie: UN solo mensaje, y la IA recuerda la vista previa', async () => {
    // Producción: llegaba la imagen y después «Va, le subo el contraste… Te envié la
    // Vista previa 4 · 4:5…»: dos mensajes que repetían lo mismo.
    b.copilot.reply = (req) => ({
      ...editPhoto(3, 'texto más grande y con más contraste')(req),
      text: 'Va, le subo el tamaño y el contraste al texto.',
    })
    const before = b.said(GROUP_A).length
    await b.receive(b.mention(b.A, 'retoca la 3 del 101, que el texto se lea mejor'))
    expect(captions().at(-1)).toMatch(
      /^Va, le subo el tamaño y el contraste al texto\.\nVista previa 1/,
    )
    expect(b.said(GROUP_A).length).toBe(before)
    const [row] = await b.t.admin<{ memory: string | null }[]>`
      select memory_text as memory from public.copilot_messages
      where tenant_id = ${b.A.tenantId} and attachment->>'type' = 'ai_image'
      order by created_at desc limit 1`
    expect(row?.memory).toMatch(/^Te envié la Vista previa 1 · /)
  })

  it('escribir sin citar justo después edita la ÚLTIMA vista previa; citar una edita ESA', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    b.copilot.reply = editAgain('un poco más de luz')
    await b.receive(b.mention(b.A, 'un poco más de luz'))
    expect(captions()[1]).toContain('Vista previa 2')
    expect(captions()[1]).toContain('basada en la 1')
    const first = media()[0]
    const firstId = (
      await b.t.admin<{ message_id: string }[]>`
      select message_id from public.copilot_images where tenant_id = ${b.A.tenantId} and number = 1`
    )[0]?.message_id
    expect(first).toBeTruthy()
    // Producción: citó la Vista previa 7 y el copiloto preguntó «¿cuál de las dos?».
    // La IA recibe cuál citó, sin ambigüedad.
    let quoted: string | null = null
    b.copilot.reply = (req) => {
      quoted = req.message.quoted_text
      return editAgain('quítale el desorden')(req)
    }
    await b.receive(b.msg(b.A, { text: 'quítale el desorden', quotedId: firstId }))
    expect(quoted).toContain('Vista previa 1 (la imagen que le enviaste)')
    expect(quoted).toContain('"preview": 1 y no preguntes cuál')
    expect(captions()[2]).toContain('Vista previa 3')
    expect(captions()[2]).toContain('basada en la 1')
  })

  it('nombrar OTRA foto abre un hilo nuevo; volver a la misma foto pregunta sobre cuál', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    b.copilot.reply = editPhoto(5, 'endereza las líneas')
    await b.receive(b.mention(b.A, 'ahora la 5 del 101, enderézala'))
    expect(captions()[1]).toContain('de la foto 5')
    expect(captions()[1]).not.toContain('basada en')
    b.copilot.reply = editPhoto(5, 'más contraste')
    await b.receive(b.mention(b.A, 'la foto 5 con más contraste'))
    expect(lastSaid()).toContain('¿Sobre la vista previa 2 o sobre la foto original?')
    expect(b.calls.generate).toHaveLength(2)
    b.copilot.reply = editPhoto(5, 'más contraste', { source: 'original' })
    await b.receive(b.mention(b.A, 'sobre la original'))
    expect(captions()[2]).not.toContain('basada en')
    // lo decide "source" de la IA, en cualquier idioma (no un regex en español).
    b.copilot.reply = editPhoto(5, 'more contrast', { source: 'preview' })
    await b.receive(b.mention(b.A, 'photo 5, on the preview please'))
    expect(captions()[3]).toContain('basada en la 3')
  })

  it('en un grupo cada persona tiene su hilo: Ana no edita la vista previa de Laura', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    b.copilot.reply = editAgain('más luz')
    await b.receive(b.mention(b.A, 'más luz', { phone: ANA }))
    expect(lastSaid()).toContain('¿Qué imagen edito?')
    expect(b.calls.generate).toHaveLength(1)
  })
})

describe('formatos (los decide la IA)', () => {
  it('«para historia y para el feed» = dos vistas previas (9:16 y 4:5), completando bordes', async () => {
    b.copilot.reply = editPhoto(2, 'pásala a historia y feed', { formats: ['9:16', '4:5'] })
    await b.receive(b.mention(b.A, 'la foto 2 del 101 para historia y para el feed'))
    expect(b.calls.generate.map((r) => r.aspect_ratio)).toEqual(['9:16', '4:5'])
    expect(b.calls.generate.every((r) => r.fit === 'extend')).toBe(true)
    expect(captions()[0]).toContain('9:16 · 768×1376')
    expect(captions().at(-1)).toContain('Completé los bordes')
    expect(captions()[0]).not.toContain('Completé los bordes')
  })

  it('la paráfrasis de la IA no suma formatos: «proporción más cuadrada» no agrega un 1:1', async () => {
    // Producción: «que no parezca un pasillo» → la IA pidió 4:5 y su instrucción decía
    // «proporción más cuadrada»; salían DOS vistas previas (4:5 y 1:1) por un solo pedido.
    b.copilot.reply = editPhoto(
      2,
      'que no parezca un pasillo: encuadre más amplio y proporción más cuadrada',
      {
        formats: ['4:5'],
      },
    )
    await b.receive(b.mention(b.A, 'la foto 2 del 101 se ve muy larga, que no parezca un pasillo'))
    expect(b.calls.generate.map((r) => r.aspect_ratio)).toEqual(['4:5'])
  })

  it('un formato no soportado usa el más cercano y lo dice (respaldo numérico del texto)', async () => {
    b.copilot.reply = editPhoto(2, 'pásala a 5:3')
    await b.receive(b.mention(b.A, 'la foto 2 del 101 en 5:3'))
    expect(captions().at(-1)).toContain('no hace 5:3')
    expect(b.calls.generate.map((r) => r.aspect_ratio)).toEqual(['16:9'])
  })

  it('el servidor no adivina por palabras: «story» sin "formats" conserva el formato', async () => {
    b.copilot.reply = editPhoto(2, 'make it brighter for my story')
    await b.receive(b.mention(b.A, 'photo 2 of 101, make it brighter for my story'))
    expect(b.calls.generate[0]).toMatchObject({ aspect_ratio: null, format_only: false })
  })

  it('Instagram sin decir cuál: la IA pregunta y no se genera nada', async () => {
    b.copilot.reply = () => ({
      intent: 'answer',
      text: '¿Para Instagram en 4:5 (vertical, el del feed) o 1:1 (cuadrada)?',
    })
    await b.receive(b.mention(b.A, 'la foto 2 del 101 para instagram'))
    expect(lastSaid()).toContain('¿Para Instagram en 4:5')
    expect(b.calls.generate).toHaveLength(0)
  })

  it('«crop it to square» (fit crop + format_only de la IA) = recorte sin IA (no cuenta en el tope)', async () => {
    b.copilot.reply = editPhoto(2, 'crop it to square', {
      formats: ['1:1'],
      fit: 'crop',
      format_only: true,
    })
    await b.receive(b.mention(b.A, 'photo 2 of 101, crop it to square'))
    expect(b.calls.generate[0]).toMatchObject({
      aspect_ratio: '1:1',
      fit: 'crop',
      format_only: true,
    })
    const [row] = await b.t.admin<{ kind: string }[]>`
      select kind from public.copilot_images where tenant_id = ${b.A.tenantId}`
    expect(row?.kind).toBe('crop')
  })
})

describe('tope diario, contenido y bloqueos', () => {
  it('tope por persona: lo que pase del tope se rechaza sin llamar al modelo', async () => {
    await setImagesConfig(b.A.client, { memberDaily: 2 })
    b.copilot.reply = editPhoto(1, 'más luz')
    await b.receive(b.mention(b.A, 'la foto 1 del 101 con más luz'))
    b.copilot.reply = editPhoto(2, 'historia y feed', { formats: ['9:16', '4:5'] })
    await b.receive(b.mention(b.A, 'la foto 2 del 101 para historia y feed'))
    expect(lastSaid()).toContain('Te quedan 1 imagen(es) hoy y pediste 2')
    b.copilot.reply = editPhoto(2, 'más luz')
    await b.receive(b.mention(b.A, 'la foto 2 del 101 con más luz'))
    b.copilot.reply = editPhoto(3, 'más luz')
    await b.receive(b.mention(b.A, 'la foto 3 del 101 con más luz'))
    expect(lastSaid()).toContain('Llegaste a tu tope de 2 imágenes por día')
    expect(b.calls.generate).toHaveLength(2)
  })

  it('rechaza ANTES del modelo lo inapropiado y lo engañoso; el amueblado virtual sí', async () => {
    for (const text of ['pon una mujer desnuda en la sala', 'agrégale el logo de Coca-Cola']) {
      b.copilot.reply = editPhoto(1, text)
      await b.receive(b.mention(b.A, `la foto 1 del 101: ${text}`))
      expect(lastSaid()).toContain('No puedo crear ni editar esa imagen')
    }
    b.copilot.reply = editPhoto(1, 'agrégale una piscina')
    await b.receive(b.mention(b.A, 'la foto 1 del 101: agrégale una piscina'))
    expect(lastSaid()).toContain('algo que el inmueble no tiene')
    b.copilot.reply = editPhoto(1, 'quita las manchas de humedad')
    await b.receive(b.mention(b.A, 'la foto 1 del 101: quita las manchas de humedad'))
    expect(lastSaid()).toContain('No puedo ocultar defectos')
    expect(b.calls.generate).toHaveLength(0)
    b.copilot.reply = editPhoto(1, 'amuebla la sala con un sofá y plantas')
    await b.receive(b.mention(b.A, 'la foto 1 del 101: amuéblala'))
    expect(b.calls.generate).toHaveLength(1)
    const [row] = await b.t.admin<{ category: string }[]>`
      select category from public.copilot_images where tenant_id = ${b.A.tenantId}`
    expect(row?.category).toBe('staging')
  })

  it('si Google la bloquea se dice y cuenta para el tope; si el modelo cae, no cuenta', async () => {
    b.state.blocked = true
    b.copilot.reply = editPhoto(1, 'más luz')
    await b.receive(b.mention(b.A, 'la foto 1 del 101 con más luz'))
    expect(lastSaid()).toContain('filtros de seguridad de Google')
    b.state.blocked = false
    b.state.down = true
    await b.receive(b.mention(b.A, 'la foto 1 del 101 con más luz'))
    expect(lastSaid()).toContain('no se descontó de tu cupo')
    expect((await previews()).map((r) => r.status)).toEqual(['blocked', 'failed'])
  })
})

describe('aislamiento entre inmobiliarias', () => {
  it('una persona de OTRA inmobiliaria no ve ni edita las vistas previas de esta', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
    await imageMember(b.B.client, { name: 'Laura B', phone: LAURA })
    await setImagesConfig(b.B.client, {})
    b.copilot.reply = editAgain('más luz', { preview: 1 })
    await b.receive(b.mention(b.B, 'la vista previa 1 con más luz'))
    expect(b.said(b.B.group).at(-1)).toContain('No encuentro tu vista previa 1')
    expect(b.calls.generate).toHaveLength(1)
    expect(await previews(b.B.tenantId)).toHaveLength(0)
  })
})

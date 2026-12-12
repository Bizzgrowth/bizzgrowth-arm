import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { purgeExpiredCopilotSheets, sheetsKey } from '../../../src/modules/copilot/image-retention'
import { ANA, GROUP_A, LAURA } from '../../support/copilot'
import {
  type ImagesBench,
  imageMember,
  imagesBench,
  propertyWithPhotos,
  queryOp,
  refOf,
  setImagesConfig,
} from '../../support/copilot-images'
import { cleanupTestData } from '../../support/int-app'

/*
 * «Mándame TODAS las fotos» (pregunta antes; con el SÍ llegan JUNTAS: consecutivas, sin
 * texto entre ellas y con el pie solo en la primera; tope por envío), el MOSAICO numerado (la
 * numeración = la posición en la galería) y el ANÁLISIS / PROMPT SUGERIDO (solo texto, con la cadena
 * de texto configurada; permiso propio «Analizar imágenes»).
 */

let b: ImagesBench
let apto = { id: '', urls: [] as string[] }
const SOLO_CONSULTA = '+573001110051'

const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
const showAll = (req: Parameters<typeof refOf>[0]) => ({
  intent: 'show_photos' as const,
  property: refOf(req, 'Apto 101'),
  photos: [],
})

beforeAll(async () => {
  b = await imagesBench()
  await imageMember(b.A.client, { name: 'Laura', phone: LAURA, canAnalyze: true })
  await imageMember(b.A.client, { name: 'Ana', phone: ANA, canImages: false, canAnalyze: false })
  await imageMember(b.A.client, {
    name: 'Solo consulta',
    phone: SOLO_CONSULTA,
    canEdit: false,
    canImages: false,
  })
  apto = await propertyWithPhotos(b, b.A.tenantId, 'Apto 101', 7)
  await setImagesConfig(b.A.client, { sendMax: 5 })
})

afterAll(async () => {
  await cleanupTestData(b.t.admin)
  await b.t.close()
})

beforeEach(async () => {
  b.provider.clear()
  b.calls.sheets.splice(0)
  b.calls.analyze.splice(0)
  b.clock.set(new Date(Date.now() + 120_000))
  await b.t.su`delete from public.copilot_actions where tenant_id = ${b.A.tenantId}`
  await b.t.su`delete from public.copilot_messages where tenant_id = ${b.A.tenantId}`
})

describe('mándame todas las fotos', () => {
  it('pregunta antes; con el SÍ llegan juntas (sin texto entre ellas, pie solo en la primera) y respeta el tope', async () => {
    b.copilot.reply = showAll
    await b.receive(b.mention(b.A, 'mándame todas las fotos del 101', { phone: SOLO_CONSULTA }))
    expect(lastSaid()).toContain('Son 7 fotos de')
    expect(lastSaid()).toContain('Te mando las primeras 5')
    expect(b.provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    b.provider.clear()
    // «Solo consultar» también: enviar fotos no cambia nada.
    await b.yes(b.A, { phone: SOLO_CONSULTA })
    const out = b.provider.sent.filter((s) => s.to === GROUP_A)
    const firstText = out.findIndex((s) => s.kind === 'text')
    const photos = out.slice(0, firstText)
    expect(photos).toHaveLength(5)
    expect(photos.every((s) => s.kind === 'media')).toBe(true)
    expect(photos.map((s) => s.media?.url)).toEqual(apto.urls.slice(0, 5))
    expect(photos[0]?.media?.caption).toBe('5 fotos de Apto 101')
    expect(photos.slice(1).every((s) => !s.media?.caption)).toBe(true)
    expect(lastSaid()).toContain('¿Quieres el mosaico numerado')
  })

  it('sin el SÍ no se manda nada (NO cancela)', async () => {
    b.copilot.reply = showAll
    await b.receive(b.mention(b.A, 'mándame todas las fotos del 101'))
    await b.yes(b.A, { text: 'no' })
    expect(b.provider.sent.filter((s) => s.kind === 'media')).toHaveLength(0)
    expect(lastSaid()).toContain('no hice nada')
  })
})

describe('mosaico numerado', () => {
  it('cada miniatura lleva el número de su posición en la galería (1 = portada)', async () => {
    b.copilot.reply = queryOp('photo_sheet', (req) => ({ property: refOf(req, 'Apto 101') }))
    await b.receive(b.mention(b.A, 'mándame el mosaico del 101', { phone: SOLO_CONSULTA }))
    expect(b.calls.sheets).toHaveLength(1)
    expect(b.calls.sheets[0]?.photos.map((p) => p.position)).toEqual([1, 2, 3, 4, 5])
    expect(b.calls.sheets[0]?.format).toBe('mosaic')
    const sent = b.provider.sent.find((s) => s.kind === 'media')
    expect(sent?.media?.caption).toContain('Mosaico de Apto 101')
    b.copilot.reply = queryOp('photo_sheet', (req) => ({
      property: refOf(req, 'Apto 101'),
      format: 'pdf',
    }))
    await b.receive(b.mention(b.A, 'y en pdf', { phone: SOLO_CONSULTA }))
    expect(b.provider.sent.filter((s) => s.kind === 'media').at(-1)?.media?.type).toBe('document')
  })

  it('retención: el mosaico y el PDF viven en su carpeta diaria y vencen a los días de las vistas previas', async () => {
    b.copilot.reply = queryOp('photo_sheet', (req) => ({ property: refOf(req, 'Apto 101') }))
    await b.receive(b.mention(b.A, 'mándame el mosaico del 101', { phone: SOLO_CONSULTA }))
    const url = b.provider.sent.filter((s) => s.kind === 'media').at(-1)?.media?.url ?? ''
    const key = b.t.deps.storage.keyFromUrl(url) ?? ''
    expect(key.startsWith(`${b.A.tenantId}/whatsapp/copilot-sheets/`)).toBe(true)
    expect(key).toMatch(/\/copilot-sheets\/\d{4}-\d{2}-\d{2}\/mosaico-[^/]+\.jpg$/)
    // Uno viejo (40 días) y uno de ayer: con los 30 días por defecto solo vence el viejo.
    const now = new Date()
    const old = sheetsKey(
      b.A.tenantId,
      new Date(now.getTime() - 40 * 86_400_000),
      'mosaico-viejo.jpg',
    )
    const recent = sheetsKey(
      b.A.tenantId,
      new Date(now.getTime() - 86_400_000),
      'mosaico-reciente.pdf',
    )
    await b.t.deps.storage.put(old, new Uint8Array([1]), 'image/jpeg')
    await b.t.deps.storage.put(recent, new Uint8Array([1]), 'application/pdf')
    const out = await purgeExpiredCopilotSheets(b.t.deps, now)
    expect(out.failed).toBe(0)
    expect(out.expired).toBeGreaterThanOrEqual(1)
    expect(await b.t.deps.storage.stat(old)).toBeNull()
    expect(await b.t.deps.storage.stat(recent)).not.toBeNull()
    expect(await b.t.deps.storage.stat(key)).not.toBeNull()
  })
})

describe('analizar y prompt sugerido (solo texto)', () => {
  it('sin «Analizar imágenes» se rechaza sin llamar a la IA; con él, usa la cadena de texto', async () => {
    b.copilot.reply = queryOp('analyze_image', (req) => ({
      property: refOf(req, 'Apto 101'),
      photo: 1,
      question: '¿sirve de portada?',
    }))
    await b.receive(b.mention(b.A, '¿la foto 1 del 101 sirve de portada?', { phone: ANA }))
    expect(lastSaid()).toContain('No tienes permiso para analizar imágenes')
    expect(b.calls.analyze).toHaveLength(0)
    await b.receive(b.mention(b.A, '¿la foto 1 del 101 sirve de portada?'))
    expect(b.calls.analyze).toHaveLength(1)
    expect(b.calls.analyze[0]?.task).toBe('analyze')
    expect(lastSaid()).toContain('Sala luminosa')
    b.copilot.reply = queryOp('suggest_image_prompt', (req) => ({
      property: refOf(req, 'Apto 101'),
      photo: 1,
    }))
    await b.receive(b.mention(b.A, 'dame un prompt para mejorar la foto 1 del 101'))
    expect(b.calls.analyze[1]?.task).toBe('prompt')
    expect(lastSaid()).toContain('Prompt sugerido')
    expect(b.calls.analyze).toHaveLength(2)
  })
})

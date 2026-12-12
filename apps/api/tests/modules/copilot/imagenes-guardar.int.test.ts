import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { purgeExpiredCopilotImages } from '../../../src/modules/copilot/image-retention'
import { findOrphans } from '../../../src/modules/property-media/repo'
import { ANA, GROUP_A, LAURA } from '../../support/copilot'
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
import { cleanupTestData } from '../../support/int-app'

/*
 * GUARDAR una vista previa con SÍ (reemplazar, agregar, portada) por la subida del panel,
 * la foto «editada con IA», la original conservada y recuperable, versiones («vuelve a la 2»),
 * honestidad comercial de toda la cadena al guardar, aviso de formato, permisos (imágenes sin
 * nivel de cambios no guarda), retención de las temporales y el panel (config, permisos auditados,
 * versiones de una foto, aislamiento).
 */

let b: ImagesBench
let apto = { id: '', urls: [] as string[] }
const SOLO_IMAGENES = '+573001110041'

const lastSaid = () => b.said(GROUP_A).at(-1) ?? ''
/** Pie de la última imagen enviada al grupo (la vista previa lleva todo en su pie). */
const lastCaption = () =>
  String(
    b.provider.sent.filter((s) => s.kind === 'media' && s.to === GROUP_A).at(-1)?.media?.caption ??
      '',
  )
const images = async () =>
  (
    await b.t.admin<
      { images: string[] }[]
    >`select images from public.properties where id = ${apto.id}`
  )[0]?.images ?? []
const editPhoto = (photo: number, instruction: string) =>
  queryOp('edit_image', (req) => ({ property: refOf(req, 'Apto 101'), photo, instruction }))
const save = (params: Record<string, unknown>) =>
  actionOp('save_image', (req) => ({ property: refOf(req, 'Apto 101'), ...params }))

beforeAll(async () => {
  b = await imagesBench()
  await imageMember(b.A.client, { name: 'Laura', phone: LAURA })
  await imageMember(b.A.client, { name: 'Ana', phone: ANA })
  await imageMember(b.A.client, { name: 'Solo imágenes', phone: SOLO_IMAGENES, canEdit: false })
  await setImagesConfig(b.A.client, {})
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
  apto = await propertyWithPhotos(b, b.A.tenantId, 'Apto 101', 4)
})

async function previewOf3() {
  b.copilot.reply = editPhoto(3, 'ilumina la sala')
  await b.receive(b.mention(b.A, 'retoca la 3 del 101'))
}

describe('guardar con SÍ', () => {
  it('reemplazar la foto 3: nada cambia sin el SÍ; con el SÍ entra por la subida del panel', async () => {
    await previewOf3()
    b.copilot.reply = save({ mode: 'replace' })
    await b.receive(b.mention(b.A, 'reemplaza la foto 3 del 101 con la vista previa'))
    expect(lastSaid()).toContain('reemplazar la foto 3 (la original se conserva')
    expect(lastSaid()).toContain('«editada con IA»')
    expect(await images()).toEqual(apto.urls)
    await b.yes(b.A)
    const after = await images()
    expect(after[2]).not.toBe(apto.urls[2])
    expect(after.filter((_u, i) => i !== 2)).toEqual(apto.urls.filter((_u, i) => i !== 2))
    const [m] = await b.t.admin<{ ai_edited: boolean }[]>`
      select ai_edited from public.property_media where url = ${after[2] ?? ''}`
    expect(m?.ai_edited).toBe(true)
    const [ev] = await b.t.admin<{ replaced_url: string; mode: string }[]>`
      select replaced_url, mode from public.copilot_image_events where tenant_id = ${b.A.tenantId} and kind = 'saved'`
    expect(ev).toMatchObject({ replaced_url: apto.urls[2], mode: 'replace' })
    const [aud] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where tenant_id = ${b.A.tenantId}
        and entity_id = ${apto.id} and action like 'property.%'`
    expect(aud?.n).toBeGreaterThan(0)
    expect(lastSaid()).toContain('guardada en')
  })

  it('sin modo, pregunta con opciones numeradas; «2» = agregar al final', async () => {
    await previewOf3()
    b.copilot.reply = save({})
    await b.receive(b.mention(b.A, 'guárdala en el 101'))
    expect(lastSaid()).toContain('1) Reemplazar la foto 3')
    expect(lastSaid()).toContain('2) Agregar al final')
    await b.receive(b.mention(b.A, '2'))
    expect(lastSaid()).toContain('agregarla al final')
    await b.yes(b.A)
    expect(await images()).toHaveLength(5)
  })

  it('una vista previa 9:16 avisa que la galería usa 4:3', async () => {
    b.copilot.reply = queryOp('edit_image', (req) => ({
      property: refOf(req, 'Apto 101'),
      photo: 2,
      instruction: 'para historia',
      formats: ['9:16'],
    }))
    await b.receive(b.mention(b.A, 'la foto 2 del 101 para historia'))
    b.copilot.reply = save({ mode: 'cover' })
    await b.receive(b.mention(b.A, 'déjala de portada del 101'))
    expect(lastSaid()).toContain('La galería usa 4:3 y esta imagen es 9:16')
  })

  it('con permiso de imágenes pero SIN nivel de cambios: genera la vista previa, no guarda', async () => {
    b.copilot.reply = editPhoto(3, 'ilumina la sala')
    await b.receive(b.mention(b.A, 'retoca la 3 del 101', { phone: SOLO_IMAGENES }))
    expect(b.calls.generate).toHaveLength(1)
    expect(lastCaption()).toContain('hace falta el nivel «Consultar y hacer cambios»')
    b.copilot.reply = save({ mode: 'replace' })
    await b.receive(b.mention(b.A, 'reemplaza la 3', { phone: SOLO_IMAGENES }))
    expect(lastSaid()).toContain('Tú puedes consultar')
    expect(await images()).toEqual(apto.urls)
  })

  it('al guardar se revisa TODA la cadena: lo engañoso de una imagen del chat no entra', async () => {
    const photo = b.msg(b.A, { type: 'image', text: '' })
    photo.mediaRef = { id: photo.messageId, mimeType: 'image/png' }
    await b.receive(photo)
    b.copilot.reply = queryOp('edit_image', () => ({ instruction: 'quita las manchas de humedad' }))
    await b.receive(
      b.mention(b.A, 'a esta foto quítale las manchas de humedad', { quotedId: photo.messageId }),
    )
    expect(b.calls.generate).toHaveLength(1)
    b.copilot.reply = save({ mode: 'append' })
    await b.receive(b.mention(b.A, 'agrégala al 101'))
    expect(lastSaid()).toContain('No puedo ocultar defectos')
    expect(await images()).toEqual(apto.urls)
  })
})

describe('versiones y original', () => {
  it('«vuelve a la versión 1» la copia como la más reciente sin IA; «recupera la original» con SÍ', async () => {
    // La foto 3 subida por el panel (su registro de multimedia, de hace días).
    await b.t.admin`insert into public.property_media
      (tenant_id, kind, status, url, storage_key, mime_type, size_bytes, updated_at)
      values (${b.A.tenantId}, 'image', 'ready', ${apto.urls[2] ?? ''}, ${b.t.deps.storage.keyFromUrl(apto.urls[2] ?? '') ?? ''},
        'image/png', 10, now() - interval '3 days')`
    await previewOf3()
    b.copilot.reply = queryOp('edit_image', () => ({ instruction: 'más contraste' }))
    await b.receive(b.mention(b.A, 'más contraste'))
    b.copilot.reply = queryOp('image_versions', () => ({ use: 1 }))
    await b.receive(b.mention(b.A, 'vuelve a la versión 1'))
    expect(lastSaid()).toContain('volví a la versión 1')
    expect(b.calls.generate).toHaveLength(2)
    b.copilot.reply = save({ mode: 'replace', position: 3 })
    await b.receive(b.mention(b.A, 'reemplaza la foto 3 del 101'))
    await b.yes(b.A)
    const saved = (await images())[2]
    b.copilot.reply = queryOp('image_versions', (req) => ({
      property: refOf(req, 'Apto 101'),
      photo: 3,
    }))
    await b.receive(b.mention(b.A, 'versiones de la foto 3 del 101'))
    expect(lastSaid()).toContain('Original (reemplazada; se conserva)')
    expect(lastSaid()).toContain('GUARDADA')
    // La original no la borra la limpieza de huérfanas (aunque pasen días).
    const orphans = await b.t.deps.data.withSystem((tx) => findOrphans(tx, new Date(), 500))
    expect(orphans.map((o) => o.url)).not.toContain(apto.urls[2])
    await b.t
      .su`delete from public.copilot_image_events where tenant_id = ${b.A.tenantId} and kind = 'saved'`
    const without = await b.t.deps.data.withSystem((tx) => findOrphans(tx, new Date(), 500))
    expect(without.map((o) => o.url)).toContain(apto.urls[2])
    await b.t
      .su`insert into public.copilot_image_events (tenant_id, image_id, kind, property_id, mode, position, saved_url, replaced_url)
      select tenant_id, id, 'saved', property_id, 'replace', 3, ${saved ?? ''}, ${apto.urls[2] ?? ''}
        from public.copilot_images where tenant_id = ${b.A.tenantId} order by created_at desc limit 1`
    // Límite por minuto del copiloto (6 por persona): sigue un minuto después.
    b.clock.advance(61_000)
    b.copilot.reply = actionOp('restore_photo', (req) => ({
      property: refOf(req, 'Apto 101'),
      photo: 3,
    }))
    await b.receive(b.mention(b.A, 'recupera la original de la foto 3 del 101'))
    expect(lastSaid()).toContain('↩️ Foto 3')
    await b.yes(b.A)
    expect((await images())[2]).toBe(apto.urls[2])
    expect(saved).not.toBe(apto.urls[2])
  })

  it('retención: vence lo nunca guardado (borra el archivo, el registro queda); lo guardado no', async () => {
    await previewOf3()
    b.copilot.reply = save({ mode: 'append' })
    await b.receive(b.mention(b.A, 'agrégala al 101'))
    await b.yes(b.A)
    b.copilot.reply = editPhoto(1, 'más luz')
    await b.receive(b.mention(b.A, 'la foto 1 del 101 con más luz'))
    const rows = await b.t.admin<{ id: string; number: number; storage_key: string }[]>`
      select id, number, storage_key from public.copilot_images where tenant_id = ${b.A.tenantId}
        order by created_at desc limit 2`
    const out = await purgeExpiredCopilotImages(b.t.deps, new Date(Date.now() + 31 * 86_400_000))
    expect(out.expired).toBeGreaterThanOrEqual(1)
    const ev = await b.t.admin<{ image_id: string }[]>`
      select image_id from public.copilot_image_events where tenant_id = ${b.A.tenantId} and kind = 'expired'`
    const unsaved = rows.find((r) => r.number === Math.max(...rows.map((x) => x.number)))
    const savedRow = rows.find((r) => r !== unsaved)
    expect(ev.map((e) => e.image_id)).toContain(unsaved?.id)
    expect(ev.map((e) => e.image_id)).not.toContain(savedRow?.id)
    expect(await b.t.deps.storage.stat(unsaved?.storage_key ?? '')).toBeNull()
    expect(await b.t.deps.storage.stat(savedRow?.storage_key ?? '')).not.toBeNull()
  })
})

describe('panel', () => {
  it('config y permisos por persona auditados; versiones de una foto; aislamiento y roles', async () => {
    const state = await b.A.client.get<{ config: { enabled: boolean }; usdPerImage: number }>(
      '/v1/tenant/copilot/images',
    )
    expect(state.body.data.config.enabled).toBe(true)
    const [aud] = await b.t.admin<{ diff: Record<string, unknown> }[]>`
      select diff from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot_member.updated' and diff ? 'canImages' limit 1`
    expect(aud?.diff.canImages).toEqual({ from: false, to: true })
    const [cfg] = await b.t.admin<{ n: number }[]>`
      select count(*)::int as n from public.audit_log where tenant_id = ${b.A.tenantId}
        and action = 'copilot.images_updated'`
    expect(cfg?.n).toBeGreaterThan(0)
    await previewOf3()
    b.copilot.reply = save({ mode: 'replace' })
    await b.receive(b.mention(b.A, 'reemplaza la foto 3 del 101'))
    await b.yes(b.A)
    const url = (await images())[2] ?? ''
    const qs = `propertyId=${apto.id}&url=${encodeURIComponent(url)}`
    const v = await b.A.client.get<{ versions: { state: string }[] }>(
      `/v1/tenant/copilot/photo-versions?${qs}`,
    )
    expect(v.status).toBe(200)
    expect(v.body.data.versions.map((x) => x.state)).toEqual(['original', 'saved'])
    const other = await b.B.client.get(`/v1/tenant/copilot/photo-versions?${qs}`)
    expect(other.status).toBe(404)
    const putOther = await b.B.client.get('/v1/tenant/copilot/images')
    expect(putOther.status).toBe(200)
    expect((putOther.body as { data: { config: { enabled: boolean } } }).data.config.enabled).toBe(
      false,
    )
  })
})

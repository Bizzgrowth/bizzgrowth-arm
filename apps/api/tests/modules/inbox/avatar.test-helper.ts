import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MEDIA_JOB_NAMES } from '../../../src/integrations/runtime'
import type { TestApp } from '../../../src/integrations/testing'
import { type AvatarConverter, processContactAvatarJob } from '../../../src/media-worker/avatar'
import type { WorkerDeps } from '../../../src/media-worker/processor'
import type { Client } from '../../support/int-app'

/*
 * Ayudantes de las pruebas de la foto de perfil: convertidor falso (no hay libvips en la
 * máquina de pruebas), ejecutar la cola `media-avatar` como el servicio `media`, leer la fila y
 * pedir archivos con la cookie del cliente.
 */

export const JPEG_A = new Uint8Array([
  0xff,
  0xd8,
  0xff,
  0xe0,
  ...Array.from({ length: 60 }, (_, i) => i),
])
export const JPEG_B = new Uint8Array([
  0xff,
  0xd8,
  0xff,
  0xe1,
  ...Array.from({ length: 60 }, (_, i) => 99 - i),
])

export const jpegResponse = (body: Uint8Array) =>
  new Response(body, { status: 200, headers: { 'content-type': 'image/jpeg' } })

export const fakeConvert: AvatarConverter = {
  dimensions: async () => ({ width: 640, height: 640 }),
  async thumb(_input, dir) {
    const out = path.join(dir, 'thumb.webp')
    await writeFile(out, `RIFF-thumb-${Date.now()}`)
    return out
  },
  async full(_input, dir) {
    const out = path.join(dir, 'full.webp')
    await writeFile(out, `RIFF-full-${Date.now()}`)
    return out
  },
}

export const workerDeps = (t: TestApp, work: string): WorkerDeps => ({
  env: {
    MEDIA_VIDEO_PRESET: 'ultrafast',
    MEDIA_VIDEO_CRF: 30,
    MEDIA_FFMPEG_THREADS: 0,
    MEDIA_TMP_DIR: work,
  },
  logger: t.deps.logger,
  storage: t.deps.storage,
  withSystem: (fn) => t.deps.data.withSystem(fn),
  hdrTonemap: false,
})

/** Ejecuta las conversiones encoladas como lo haría el servicio `media`. */
export async function runMediaAvatars(t: TestApp, work: string) {
  const jobs = t.queue.pending.filter((j) => j.name === MEDIA_JOB_NAMES.avatar)
  for (const j of jobs) t.queue.pending.splice(t.queue.pending.indexOf(j), 1)
  const out = []
  for (const j of jobs) {
    const d = j.data as { tenantId: string; leadId: string; hash: string }
    out.push(await processContactAvatarJob(workerDeps(t, work), d, fakeConvert))
  }
  return out
}

export interface AvatarRowView {
  lead_id: string
  status: string
  source_hash: string | null
  source_key: string | null
  thumb_key: string | null
  full_key: string | null
  checked_at: Date | null
}

export async function avatarRow(t: TestApp, leadId: string): Promise<AvatarRowView | null> {
  const [row] = await t.admin<AvatarRowView[]>`select lead_id, status, source_hash, source_key,
      thumb_key, full_key, checked_at from public.contact_avatars where lead_id = ${leadId}`
  return row ?? null
}

/** ¿Existe el archivo en el almacenamiento? */
export const exists = async (t: TestApp, key: string | null | undefined) =>
  !!key && (await t.deps.storage.stat(key)) !== null

/** GET binario con la cookie del cliente (el cliente de pruebas decodifica como texto). */
export const getFile = (t: TestApp, c: Client, url: string) =>
  t.app.request(url, { headers: { Cookie: c.cookie } })

import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sniffImageFormat } from '@inmobiliaria/contracts'
import { and, eq } from 'drizzle-orm'
import { contactAvatars } from '../db/schema'
import { publishEvent } from '../realtime/hub'
import { imageLimitError, imageLimitsFromEnv } from './limits'
import { limitsOf, type WorkerDeps } from './processor/common'
import { MediaError, run, vipsDimensions } from './tools'

/*
 * Cola `media-avatar`: foto de perfil de un contacto que la API descargó del CDN de
 * WhatsApp (`modules/inbox/avatar.ts`). Crea dos WebP sin metadatos:
 *  - miniatura 128×128 recortada al centro (lista, cabecera; 40–44 px en pantalla hasta DPR 3,
 *    ~3–6 KB: en una red de 30 KB/s la lista entera de 30 chats baja en pocos segundos);
 *  - grande ≤ 640 px (el tamaño máximo que publica WhatsApp; visor y panel del perfil, ~20–40 KB).
 * Lee y escribe SOLO estado y claves de `contact_avatars` (rol `app_media`, permisos por columna;
 * migración 0350). Si la API guardó otra foto mientras tanto (huella distinta), no pisa nada.
 */

export interface AvatarJob {
  tenantId: string
  leadId: string
  hash: string
}

/** Conversión (inyectable en pruebas: aquí no hay libvips). */
export interface AvatarConverter {
  dimensions(input: string): Promise<{ width: number; height: number }>
  thumb(input: string, work: string, signal?: AbortSignal): Promise<string>
  full(input: string, work: string, signal?: AbortSignal): Promise<string>
}

const WEB_PHOTOS = new Set(['jpeg', 'png', 'webp'])

export const vipsAvatarConverter: AvatarConverter = {
  dimensions: vipsDimensions,
  async thumb(input, work, signal) {
    const out = path.join(work, 'avatar-thumb.webp')
    await run(
      'vipsthumbnail',
      [
        input,
        '--size',
        '128x128',
        '--smartcrop',
        'centre',
        '-o',
        `${out}[Q=75,keep=none,effort=4]`,
      ],
      { timeoutMs: 60_000, signal },
    )
    return out
  },
  async full(input, work, signal) {
    const out = path.join(work, 'avatar-full.webp')
    await run(
      'vipsthumbnail',
      [input, '--size', '640x640>', '-o', `${out}[Q=82,keep=none,effort=4]`],
      {
        timeoutMs: 60_000,
        signal,
      },
    )
    return out
  },
}

async function head(file: string): Promise<Uint8Array> {
  const fh = await open(file, 'r')
  try {
    const buf = new Uint8Array(64)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead)
  } finally {
    await fh.close()
  }
}

export type AvatarJobResult = 'ready' | 'failed' | 'stale'

export async function processContactAvatarJob(
  deps: WorkerDeps,
  job: AvatarJob,
  convert: AvatarConverter = vipsAvatarConverter,
): Promise<AvatarJobResult> {
  const [row] = await deps.withSystem((tx) =>
    tx
      .select({
        id: contactAvatars.id,
        tenantId: contactAvatars.tenantId,
        leadId: contactAvatars.leadId,
        status: contactAvatars.status,
        sourceHash: contactAvatars.sourceHash,
        sourceKey: contactAvatars.sourceKey,
        thumbKey: contactAvatars.thumbKey,
        fullKey: contactAvatars.fullKey,
      })
      .from(contactAvatars)
      .where(eq(contactAvatars.leadId, job.leadId)),
  )
  if (!row || row.tenantId !== job.tenantId) return 'stale'
  if (row.status !== 'processing' || row.sourceHash !== job.hash || !row.sourceKey) return 'stale'
  const prefix = `${row.tenantId}/contact-avatars/${row.leadId}/`
  // Solo la carpeta de fotos de ESE contacto (nunca otra ruta del almacenamiento).
  if (!row.sourceKey.startsWith(prefix) || row.sourceKey.includes('..')) return 'stale'
  const base = `${prefix}${job.hash.slice(0, 16)}`
  const work = await mkdtemp(path.join(deps.env.MEDIA_TMP_DIR ?? tmpdir(), 'avatar-'))
  const created: string[] = []
  let patch: Partial<typeof contactAvatars.$inferInsert>
  try {
    const local = await deps.storage.toLocalFile(row.sourceKey, work)
    try {
      const format = sniffImageFormat(await head(local.path))
      if (!format || !WEB_PHOTOS.has(format)) throw new MediaError('La foto de perfil no es válida')
      const dims = await convert.dimensions(local.path)
      const tooBig = imageLimitError({ ...dims, pages: 1 }, imageLimitsFromEnv(limitsOf(deps)))
      if (tooBig) throw new MediaError(tooBig)
      const thumb = await deps.storage.putFile(
        `${base}-thumb.webp`,
        await convert.thumb(local.path, work, deps.signal),
        'image/webp',
        { move: true },
      )
      created.push(thumb.key)
      const full = await deps.storage.putFile(
        `${base}-full.webp`,
        await convert.full(local.path, work, deps.signal),
        'image/webp',
        { move: true },
      )
      created.push(full.key)
      patch = { status: 'ready', thumbKey: thumb.key, fullKey: full.key, sourceKey: null }
    } finally {
      await local.cleanup()
    }
  } catch (err) {
    if (!(err instanceof MediaError)) throw err
    deps.logger.warn({ err: err.message, leadId: row.leadId }, 'foto de perfil no procesable')
    // Se conserva la anterior si había; sin huella para reintentar en el próximo refresco.
    patch = { status: row.thumbKey ? 'ready' : 'failed', sourceKey: null, sourceHash: null }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
  const applied = await deps.withSystem(async (tx) => {
    const done = await tx
      .update(contactAvatars)
      .set(patch)
      .where(
        and(
          eq(contactAvatars.id, row.id),
          eq(contactAvatars.status, 'processing'),
          eq(contactAvatars.sourceHash, job.hash),
        ),
      )
      .returning({ id: contactAvatars.id })
    if (done.length > 0 && patch.status === 'ready' && patch.thumbKey) {
      await publishEvent(tx, row.tenantId, 'conversation.avatar', { leadId: row.leadId })
    }
    return done.length > 0
  })
  const converted = patch.status === 'ready' && !!patch.thumbKey
  // Lista la nueva: sobran el original y la versión anterior. Si falló, solo el original (la
  // anterior sigue en uso). Si otra foto ganó la carrera, sobra lo recién creado.
  const obsolete = !applied
    ? created
    : (converted ? [row.sourceKey, row.thumbKey, row.fullKey] : [row.sourceKey]).filter(
        (k): k is string => !!k && !created.includes(k),
      )
  for (const key of obsolete) await deps.storage.delete(key).catch(() => undefined)
  if (!applied) return 'stale'
  return converted ? 'ready' : 'failed'
}

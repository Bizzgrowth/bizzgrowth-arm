import { randomUUID } from 'node:crypto'
import { PROPERTY_STATUS_LABELS } from '@inmobiliaria/contracts'
import { and, eq, gte, inArray, sql } from 'drizzle-orm'
import { copilotVideos } from '../../../db/schema'
import { MEDIA_JOB_NAMES } from '../../../integrations/runtime'
import { cleanText, type ReelJob, reelOutputKey } from '../../../media-worker/reel/plan'
import { propertyName } from '../format'
import { fail } from './image-gen'
import { loadImagesConfig } from './image-store'
import { loadProperty } from './property'
import type { ActionCtx, CopilotDeps, QueryDef, QueryResult } from './types'
import { pickPhotos, pickSeconds, reelTexts } from './video-texts'

/*
 * «HAZME UN VIDEO DEL MIRADOR» (COPILOTO.md §11, MULTIMEDIA.md §13): video 9:16 para estados
 * de WhatsApp / reels con las fotos de la publicación (portada primero, hasta 8, o las que pida la
 * persona), movimiento suave y fundidos, y los datos REALES de la ficha. Solo LECTURA (no cambia
 * nada): sin SÍ, con el permiso del panel de ver propiedades y un tope diario por inmobiliaria
 * (Configuración › Copiloto › Imágenes con IA › «Videos por día»; gasta CPU, no IA).
 * El trabajo pesado va en el servicio `media` (cola `media-copilot-video`); aquí se encola y se
 * responde «Lo estoy armando». La entrega al MISMO chat la hace `video-delivery.ts`.
 */

/** Mientras uno está en curso no se encola otro igual (repite el pedido = espera ese). */
const BUSY_MINUTES = 15

/** Videos de la inmobiliaria en 24 h que cuentan para el tope (los que no salieron no cuentan). */
export async function videosUsed(
  deps: Pick<CopilotDeps, 'data'>,
  tenantId: string,
  now: Date,
): Promise<number> {
  const since = new Date(now.getTime() - 24 * 3_600_000)
  const [row] = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(copilotVideos)
        .where(
          and(
            eq(copilotVideos.tenantId, tenantId),
            inArray(copilotVideos.status, ['queued', 'sent']),
            gte(copilotVideos.createdAt, since),
          ),
        ),
    { readOnly: true },
  )
  return row?.n ?? 0
}

async function busy(ctx: ActionCtx, propertyId: string): Promise<boolean> {
  const since = new Date(ctx.now.getTime() - BUSY_MINUTES * 60_000)
  const [row] = await ctx.deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: copilotVideos.id })
        .from(copilotVideos)
        .where(
          and(
            eq(copilotVideos.tenantId, ctx.scope.auth.tenant.id),
            eq(copilotVideos.memberId, ctx.member.id),
            eq(copilotVideos.propertyId, propertyId),
            eq(copilotVideos.status, 'queued'),
            gte(copilotVideos.createdAt, since),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return Boolean(row)
}

/** Clave del logo de la inmobiliaria en el almacenamiento propio (null = sin logo o externo). */
function logoKey(ctx: ActionCtx): string | null {
  const url = ctx.scope.auth.tenant.logoUrl
  const key = url ? ctx.deps.storage.keyFromUrl(url) : null
  return key?.startsWith(`${ctx.scope.auth.tenant.id}/`) ? key : null
}

export const makeVideoQuery: QueryDef = {
  kind: 'make_video',
  level: 'query',
  description:
    'VIDEO corto vertical (9:16) para estados de WhatsApp o reels de UN apartamento, con sus fotos (portada primero, hasta 8), movimiento suave y el precio, la zona y los datos REALES de la ficha; llega al chat en un momento. Sin costo de IA. "photos" = solo si la persona nombra fotos («solo la 1, 3 y 7»); "seconds" = solo si dice la duración (15–30); "highlight" = solo un texto destacado que la persona pidió poner, copiado tal cual (nunca lo inventes).',
  params: '{"property": "P1", "photos": [1, 3, 7], "seconds": 20, "highlight": "¡Estrena!"}',
  async run(ctx, params): Promise<QueryResult> {
    const p = await loadProperty(ctx, params.property, params.property_id)
    if (!p) return fail('¿De cuál apartamento hago el video? No lo encontré.', 'not_found')
    if (p.status !== 'active' && p.status !== 'reserved') {
      const status = PROPERTY_STATUS_LABELS[p.status as keyof typeof PROPERTY_STATUS_LABELS]
      return fail(
        `${propertyName(p)} está ${(status ?? p.status).toLowerCase()}: los videos para estados son de lo que está disponible. Si vuelve a estar activo, te lo armo.`,
        'conflict',
      )
    }
    const images = p.images ?? []
    if (!images.length) {
      return fail(`${propertyName(p)} no tiene fotos todavía: mándamelas y luego armo el video.`)
    }
    const picked = pickPhotos(images, params.photos)
    if (!picked) {
      return fail(
        `${propertyName(p)} tiene ${images.length} foto(s). ¿Cuáles pongo en el video? Dime los números (1 = portada).`,
      )
    }
    const tenantId = ctx.scope.auth.tenant.id
    if (await busy(ctx, p.id)) {
      return {
        ok: true,
        text: `Ya estoy armando el video de ${propertyName(p)}; te lo mando en cuanto esté.`,
      }
    }
    const config = await loadImagesConfig(ctx.deps, tenantId)
    const used = await videosUsed(ctx.deps, tenantId, ctx.now)
    if (used >= config.videoDaily) {
      return fail(
        `La inmobiliaria llegó al tope de videos por hoy (${config.videoDaily} en 24 h). Un administrador lo puede cambiar en Configuración › Notificaciones › Copiloto del equipo.`,
        'daily_limit',
      )
    }
    const { seconds, clamped } = pickSeconds(params.seconds, picked.positions.length)
    const highlight = cleanText(params.highlight, 40)
    const logo = logoKey(ctx)
    const id = randomUUID()
    const output = reelOutputKey(tenantId, id)
    const job: ReelJob = {
      videoId: id,
      tenantId,
      photos: picked.positions
        .map((n) => ctx.deps.storage.keyFromUrl(images[n - 1] ?? ''))
        .filter((k): k is string => Boolean(k)),
      logo,
      seconds,
      texts: reelTexts(p, { highlight, brand: logo ? null : ctx.scope.auth.tenant.name }),
      output,
    }
    if (!job.photos.length) {
      return fail(`No pude leer las fotos de ${propertyName(p)} para el video.`, 'not_supported')
    }
    await ctx.deps.data.withSystem((tx) =>
      tx.insert(copilotVideos).values({
        id,
        tenantId,
        memberId: ctx.member.id,
        propertyId: p.id,
        chat: ctx.chat.chat,
        replyTo: ctx.replyTo || ctx.chat.chat,
        channelId: ctx.channel.row.id,
        requestId: ctx.requestId ?? null,
        options: { photos: picked.positions, seconds, highlight },
        storageKey: output,
        createdAt: ctx.now,
      }),
    )
    try {
      await ctx.deps.integrations.queue.send(MEDIA_JOB_NAMES.copilotVideo, { ...job })
    } catch (err) {
      await ctx.deps.data.withSystem((tx) =>
        tx
          .update(copilotVideos)
          .set({ status: 'failed', error: 'No se pudo encolar', finishedAt: ctx.now })
          .where(eq(copilotVideos.id, id)),
      )
      ctx.deps.logger.warn({ err: String(err), copilot: true }, 'copiloto: no se encoló el video')
      return fail('No pude empezar el video ahora. Inténtalo en unos minutos.', 'video_failed')
    }
    const n = job.photos.length
    const note = clamped ? ` (los estados admiten de 15 a 30 s: lo hago de ${seconds} s)` : ''
    const text = `🎬 Lo estoy armando: video vertical de ${seconds} s con ${n} foto${n === 1 ? '' : 's'} de ${propertyName(p)}${note}. Te lo mando en un momento.`
    return { ok: true, text, log: `(Estoy armando un video de ${p.title} para estados.)` }
  },
}

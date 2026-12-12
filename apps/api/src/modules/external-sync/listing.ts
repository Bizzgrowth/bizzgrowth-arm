import { readFile } from 'node:fs/promises'
import { and, eq, inArray } from 'drizzle-orm'
import type { AppDeps } from '../../context'
import { withPublicCatalog } from '../../db/ops/public-catalog'
import { publicCatalogProperties as pcp, propertyMedia } from '../../db/schema'
import { ensureJpegKey } from '../../integrations/meta-messaging/jpeg'
import { checkMediaUrl } from '../../integrations/runtime-media'
import {
  availablePropertyFilter,
  type PcpRow,
  publicMediaByUrl,
  publishable,
  publishablePropertyFilter,
  showPricesByTenant,
} from '../public/service'
import { targetPolicyFromEnv } from '../webhooks-out/ssrf'

/*
 * Lo que Wasi puede recibir de una propiedad = EXACTAMENTE lo que muestra el portal: se lee
 * con el rol `app_public` de la vista del catálogo (activa, aprobada por moderación, de una
 * inmobiliaria publicada con número de contacto — y completa: título, precio e
 * imágenes). Si no aparece ahí, no se publica (y si estaba publicada, se retira). la vista
 * también trae las reservadas (el portal las muestra con su cinta), pero a Wasi solo va lo
 * `active`: una reservada se retira como cualquier estado que no es activo.
 */

type Deps = Pick<AppDeps, 'dbs' | 'data' | 'storage' | 'env' | 'integrations'>

/** Fotos máximas que se suben a Wasi por propiedad. */
export const WASI_MAX_PHOTOS = 20
/** Wasi: tamaño máximo razonable de cada foto enviada. */
const MAX_PHOTO_BYTES = 8 * 1024 * 1024

export interface PublicListing {
  row: PcpRow
  showPrices: boolean
  /** URLs de fotos publicables (listas y aprobadas), en el orden de la propiedad. */
  photos: string[]
  /** Fotos de la propiedad que aún no son publicables (procesándose o en revisión). */
  waiting: number
}

export async function loadPublicListing(
  deps: Deps,
  tenantId: string,
  propertyId: string,
): Promise<PublicListing | null> {
  return withPublicCatalog(deps.dbs.app, async (tx) => {
    const [row] = await tx
      .select()
      .from(pcp)
      .where(
        and(
          eq(pcp.tenantId, tenantId),
          eq(pcp.id, propertyId),
          publishablePropertyFilter,
          availablePropertyFilter,
        ),
      )
      .limit(1)
    if (!row) return null
    const prices = await showPricesByTenant(tx, [tenantId])
    const media = await publicMediaByUrl(tx, deps, tenantId, row.images)
    const photos = publishable(row.images, media)
    return {
      row,
      showPrices: prices.get(tenantId) ?? false,
      photos,
      waiting: row.images.length - photos.length,
    }
  })
}

/** ¿Alguna foto de la propiedad sigue procesándose? (vale la pena esperar y reintentar). */
export async function photosProcessing(
  deps: Pick<AppDeps, 'data'>,
  tenantId: string,
  urls: string[],
): Promise<boolean> {
  if (urls.length === 0) return false
  const rows = await deps.data.withSystem(
    (tx) =>
      tx
        .select({ id: propertyMedia.id })
        .from(propertyMedia)
        .where(
          and(
            eq(propertyMedia.tenantId, tenantId),
            eq(propertyMedia.status, 'processing'),
            inArray(propertyMedia.url, urls),
          ),
        )
        .limit(1),
    { readOnly: true },
  )
  return rows.length > 0
}

/**
 * Bytes JPEG/PNG de una foto pública del tenant (o del seed) para subirla a Wasi. Las WebP se
 * convierten con el servicio de IA y quedan en caché (misma ruta que Instagram). Fotos
 * externas o de otro tenant: null (no se envían).
 */
export async function photoBytes(
  deps: Deps,
  tenantId: string,
  url: string,
): Promise<{ data: Uint8Array; mimeType: string; filename: string } | null> {
  const check = checkMediaUrl(deps.storage, { tenantId }, url, targetPolicyFromEnv(deps.env))
  if (!check.ok || check.kind !== 'storage') return null
  const key = await ensureJpegKey({ storage: deps.storage, ai: deps.integrations.ai }, check.key)
  if (!key) return null
  const st = await deps.storage.stat(key)
  if (!st || st.size > MAX_PHOTO_BYTES) return null
  const local = await deps.storage.toLocalFile(key)
  try {
    const data = new Uint8Array(await readFile(local.path))
    const png = key.toLowerCase().endsWith('.png')
    return {
      data,
      mimeType: png ? 'image/png' : 'image/jpeg',
      filename: png ? 'foto.png' : 'foto.jpg',
    }
  } finally {
    await local.cleanup()
  }
}

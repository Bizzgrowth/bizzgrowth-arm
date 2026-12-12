import { CARD_GALLERY_MAX, type PropertyListItem } from '@inmobiliaria/contracts'
import type { Tx } from '../../db/client'
import type { StorageService } from '../../integrations/storage'
import { withBlockedMedia } from '../moderation/service'
import { galleryThumbsOf } from '../property-media/card-photos'
import { mediaByUrl } from '../property-media/service'

/**
 * Multimedia del listado del panel con UNA consulta para la página entera: `media` = portada y
 * videos (lo que pinta la tarjeta) y `galleryThumbs` = fotos 2.ª–6.ª livianas para el ciclo de
 * fotos de la tarjeta. Las fotos sin aprobar no tienen versiones públicas (`toPropertyMedia`)
 * y por eso no entran al ciclo.
 */
export async function attachListMedia(
  tx: Tx,
  storage: Pick<StorageService, 'urlFor'>,
  tenantId: string,
  items: PropertyListItem[],
): Promise<PropertyListItem[]> {
  // de las que no se publican por una foto para adultos se leen TODAS sus fotos (para
  // señalar cuál), en la misma consulta.
  const urls = items.flatMap((p) => [
    ...(p.moderation?.status === 'blocked' ? p.images : p.images.slice(0, CARD_GALLERY_MAX)),
    ...p.videos,
  ])
  const byUrl = await mediaByUrl(tx, storage, tenantId, urls)
  if (byUrl.size === 0) return items
  return items.map((p) =>
    withBlockedMedia(
      {
        ...p,
        media: [...p.images.slice(0, 1), ...p.videos].flatMap((u) => byUrl.get(u) ?? []),
        galleryThumbs: galleryThumbsOf(p.images, byUrl),
      },
      byUrl,
    ),
  )
}

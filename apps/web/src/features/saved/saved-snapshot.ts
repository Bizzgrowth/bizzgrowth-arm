import type { PortalListItem, PublicProperty } from '@inmobiliaria/contracts'
import type { SavedInput } from './saved-store'

/*
 * Instantánea mínima que se guarda con cada inmueble: lo justo para pintarlo al instante y
 * para reconocerlo si deja de publicarse. Sin precio ni datos de contacto (ver saved-store.ts).
 */

/** Desde una tarjeta del portal (destacados, recientes, listado). */
export function savedFromListItem(p: PortalListItem): SavedInput {
  return {
    id: p.id,
    slug: p.tenant.slug,
    snap: {
      title: p.title,
      propertyType: p.propertyType,
      zone: p.zone,
      city: p.city,
      cover: p.coverThumbUrl ?? p.images[0] ?? null,
    },
  }
}

/** Desde la ficha pública (la miniatura de la portada si la hay; si no, la foto). */
export function savedFromProperty(p: PublicProperty, slug: string): SavedInput {
  const first = p.images[0] ?? null
  const thumb = first ? p.media.find((m) => m.url === first)?.thumbUrl : null
  return {
    id: p.id,
    slug,
    snap: {
      title: p.title,
      propertyType: p.propertyType,
      zone: p.zone,
      city: p.city,
      cover: thumb ?? first,
    },
  }
}

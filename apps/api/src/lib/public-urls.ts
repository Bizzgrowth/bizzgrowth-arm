/*
 * Enlaces públicos del catálogo (`/p/:slug` y su ficha). Una sola fuente para los que se mandan
 * por WhatsApp: la IA de clientes (pipeline/reply-send.ts) y el copiloto del equipo.
 */

const base = (publicAppUrl: string) => publicAppUrl.replace(/\/+$/, '')

/** Ficha pública de un inmueble: `${PUBLIC_APP_URL}/p/${slug}/propiedades/${id}`. */
export const publicPropertyUrl = (publicAppUrl: string, slug: string, id: string) =>
  `${base(publicAppUrl)}/p/${encodeURIComponent(slug)}/propiedades/${encodeURIComponent(id)}`

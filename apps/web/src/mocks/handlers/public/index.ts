import { delay, type HttpHandler, HttpResponse, http } from 'msw'
import { apiError, json, pub } from '../shared-b'
import { properties, TENANTS } from './catalog-data'
import { portalHandlers } from './portal'
import { searchCatalog } from './search'
import { similarHandlers } from './similar'

/** Catálogo público de demostración (slugs `demo` y `andina-propiedades`; otros → 404) y portal. */

function tenantOr404(slug: string) {
  return TENANTS[slug] ?? null
}

export const publicHandlers: HttpHandler[] = [
  // Datos del operador para los textos legales (ficticios en la demostración).
  http.get(pub('/legal-company'), () =>
    json({
      company: {
        razonSocial: 'Inmobiliaria Demo S.A.S.',
        registro: 'NIT 900.000.000-0',
        domicilio: 'Cra. 43A #1-50, El Poblado',
        ciudad: 'Bogotá',
        jurisdiccion: 'Bogotá',
        correoDatos: 'datos@ejemplo.com',
        telefono: '+57 300 000 0000',
      },
      reviewed: false,
    }),
  ),

  http.get(pub('/catalog/:slug'), async ({ params }) => {
    await delay(150)
    const t = tenantOr404(String(params.slug))
    return t ? json(t) : apiError(404, 'NOT_FOUND', 'Catálogo no encontrado')
  }),

  http.get(pub('/catalog/:slug/properties'), async ({ params, request }) => {
    await delay(350)
    if (!tenantOr404(String(params.slug))) {
      return apiError(404, 'NOT_FOUND', 'Catálogo no encontrado')
    }
    return json(searchCatalog(properties, new URL(request.url)))
  }),

  http.get(pub('/catalog/:slug/properties/:id'), async ({ params }) => {
    await delay(250)
    const t = tenantOr404(String(params.slug))
    const p = t ? properties.find((x) => x.id === params.id) : undefined
    if (!p) return apiError(404, 'NOT_FOUND', 'Propiedad no encontrada')
    // Como la API, `aiEdited` solo viaja si la inmobiliaria activó el aviso.
    const notice = t?.publicSettings.ai_edited_notice ?? false
    return json(notice ? p : { ...p, media: p.media.map(({ aiEdited: _a, ...m }) => m) })
  }),

  http.post(
    pub('/catalog/:slug/properties/:id/view'),
    () => new HttpResponse(null, { status: 204 }),
  ),

  ...portalHandlers,
  ...similarHandlers,
]

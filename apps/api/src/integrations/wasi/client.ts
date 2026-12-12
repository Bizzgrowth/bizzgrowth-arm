import { boundedFetch, type HttpFetch, readBody, request, UpstreamError } from '../http'

/*
 * Cliente de la API de Wasi (CRM inmobiliario, https://api.wasi.co/guide/es/).
 * CONFIRMADO en la guía pública:
 *  - Autenticación: `id_company` + `wasi_token` en cada petición (query string).
 *  - Crear inmueble: `POST /v1/property/add` (campos "modificables" de property_details) →
 *    `{ id_property, status: 'success' }`.
 *  - Datos de la empresa (prueba de credenciales): `GET /v1/company/details`.
 *  - Subir imagen: `POST /v1/property/upload-image/{id_property}` multipart con `image`
 *    (PNG/JPG/GIF), `description` y `position`.
 *  - `id_publish_on_map`: 1 no publicar · 2 publicar zona (aproximado) · 3 punto exacto.
 *    Regla de negocio: la ubicación pública NUNCA es exacta → siempre 2 y
 *    además se desplazan las coordenadas (`approximateCoordinates`).
 *  - Actualizar: `api.wasi.co/v1/property/update/{id_property}` con los campos
 *    "modificables" (GET o POST) → `{ status: 'success' }`. `id_status_on_page` es modificable:
 *    1 Activo · 2 Inactivo · 3 Destacado · 4 Eliminado (guía "Estado en la página").
 *  - La guía NO documenta borrar un inmueble ni borrar/listar sus imágenes por id (solo
 *    galerías de lectura): retirar = `id_status_on_page` 2 (o 4 si la borramos aquí).
 *    TODO (requiere cuenta Wasi): confirmar si la respuesta de `add` trae la URL pública
 *    (`link`) y cómo quitar fotos que ya no están en la propiedad.
 * TODO (requiere cuenta Wasi): los identificadores de catálogo (`id_property_type`, `id_country`,
 * `id_region`, `id_city`, `id_location`, `id_currency`, `id_availability`, `id_status_on_page`,
 * `id_property_condition`) son tablas propias de Wasi; se configuran por tenant en
 * `integration_settings.wasi.config.defaults` o vienen en los datos del inmueble.
 */

export interface WasiConfig {
  apiUrl: string
  idCompany: string
  token: string
}

/** Campos mínimos para crear un inmueble en Wasi (nombres exactos de la API). */
export interface WasiPropertyInput {
  id_property_type: number
  id_country: number
  id_region: number
  id_city: number
  id_location?: number
  id_currency?: number
  id_availability?: number
  id_status_on_page?: number
  id_property_condition?: number
  /** Asesor de Wasi responsable (opcional, `defaults.id_user`). */
  id_user?: number
  for_sale: boolean
  for_rent: boolean
  title: string
  address?: string
  zone?: string
  observations?: string
  area?: number
  built_area?: number
  sale_price?: number
  rent_price?: number
  maintenance_fee?: number
  bedrooms?: number
  bathrooms?: number
  garages?: number
  stratum?: number
  latitude?: string
  longitude?: string
  reference?: string
}

/** Estado en la página de Wasi (`id_status_on_page`). */
export const WASI_STATUS_ON_PAGE = { active: 1, inactive: 2, featured: 3, deleted: 4 } as const

export interface WasiClient {
  createProperty(input: WasiPropertyInput): Promise<{ id: string; url: string | null }>
  /** Actualiza los campos modificables (el pin sigue siendo SIEMPRE aproximado). */
  updateProperty(
    propertyId: string,
    input: Partial<WasiPropertyInput> & { id_status_on_page?: number },
  ): Promise<void>
  uploadImage(
    propertyId: string,
    image: { data: Uint8Array; mimeType: string; filename: string },
    position: number,
    description?: string,
  ): Promise<void>
  /** Prueba de credenciales (consulta de la compañía). */
  ping(): Promise<void>
}

/**
 * Coordenadas aproximadas: desplaza el punto entre ~150 y ~400 m en una dirección
 * pseudoaleatoria determinista (misma propiedad → mismo desplazamiento).
 */
export function approximateCoordinates(
  lat: number,
  lng: number,
  seed: string,
): { latitude: string; longitude: string } {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const angle = ((h % 360) * Math.PI) / 180
  const meters = 150 + (h % 250)
  const dLat = (meters * Math.cos(angle)) / 111_320
  const dLng = (meters * Math.sin(angle)) / (111_320 * Math.cos((lat * Math.PI) / 180))
  return { latitude: (lat + dLat).toFixed(6), longitude: (lng + dLng).toFixed(6) }
}

type Json = Record<string, unknown>

/** Respuesta máxima de Wasi (SEC-50): sus respuestas JSON ocupan pocos KB. */
const WASI_MAX_RESPONSE_BYTES = 1024 * 1024

export function createWasiClient(cfg: WasiConfig, fetchFn: HttpFetch): WasiClient {
  const base = cfg.apiUrl.replace(/\/+$/, '')
  // SEC-50: sin seguir redirecciones (el token va en la URL) y con la respuesta acotada.
  const f = boundedFetch(fetchFn, 'Wasi', WASI_MAX_RESPONSE_BYTES)
  const auth = `id_company=${encodeURIComponent(cfg.idCompany)}&wasi_token=${encodeURIComponent(cfg.token)}`

  async function call(
    path: string,
    body?: RequestInit['body'],
    headers?: Record<string, string>,
  ): Promise<Json> {
    const res = await request(f, 'Wasi', `${base}${path}${path.includes('?') ? '&' : '?'}${auth}`, {
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers,
      timeoutMs: 60_000,
    })
    const data = (await readBody(res)) as Json | string | null
    const obj = data && typeof data === 'object' ? data : {}
    if (!res.ok || obj.status === 'error') {
      const msg = typeof obj.message === 'string' ? obj.message : JSON.stringify(data)
      throw new UpstreamError('Wasi', res.ok ? 422 : res.status, `Wasi: ${msg.slice(0, 300)}`, data)
    }
    return obj
  }

  /** Campos → formulario (`id_publish_on_map` 2 = zona aproximada, siempre). */
  const formOf = (input: Record<string, unknown>) => {
    const form = new URLSearchParams()
    for (const [k, v] of Object.entries({ ...input, id_publish_on_map: 2 })) {
      if (v === undefined || v === null) continue
      form.set(k, typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v))
    }
    return form.toString()
  }
  const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' }

  return {
    async createProperty(input) {
      const data = await call('/property/add', formOf({ ...input }), FORM)
      const id = data.id_property ?? data.id
      if (id === undefined || id === null)
        throw new UpstreamError('Wasi', 502, 'Wasi no devolvió id_property')
      const link = typeof data.link === 'string' ? data.link : null
      return { id: String(id), url: link }
    },

    async updateProperty(propertyId, input) {
      await call(`/property/update/${encodeURIComponent(propertyId)}`, formOf({ ...input }), FORM)
    },

    async uploadImage(propertyId, image, position, description) {
      const form = new FormData()
      form.set(
        'image',
        new Blob([Buffer.from(image.data)], { type: image.mimeType }),
        image.filename,
      )
      form.set('position', String(position))
      if (description) form.set('description', description)
      await call(`/property/upload-image/${encodeURIComponent(propertyId)}`, form)
    },

    async ping() {
      await call('/company/details')
    },
  }
}

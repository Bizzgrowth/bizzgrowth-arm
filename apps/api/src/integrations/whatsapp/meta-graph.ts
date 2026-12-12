import { type HttpFetch, readBody, request } from '../http'
import { toE164 } from './phone'
import { ProviderError } from './types'

/*
 * Llamadas al Graph de Meta para CONECTAR la Cloud API sin tocar el panel de Meta ( * CANALES-Y-BANDEJA.md §4): descubrir WABA y números a partir de un token ("pega el token"),
 * registrar el número con su PIN, suscribir la app a la WABA con URL de webhook PROPIA
 * (`override_callback_uri`), plantillas (listar y crear) y canjear el código de Embedded Signup.
 * El token solo vive en la petición (no se guarda en el descubrimiento).
 * TODO(verificar con cuenta real de Meta): `debug_token` con token de usuario del sistema,
 * `override_callback_uri` por WABA y `register` (ver INTEGRACIONES.md). Fixtures en las pruebas.
 */

type Json = Record<string, unknown>
const asObj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const asStr = (v: unknown): string => (typeof v === 'string' ? v : '')
const asList = (v: unknown): Json[] => (Array.isArray(v) ? v.map(asObj) : [])

export interface MetaGraphConfig {
  graphVersion: string
  fetch: HttpFetch
  /** Base del Graph (pruebas). */
  graphUrl?: string
}

export interface DiscoveredPhone {
  wabaId: string
  wabaName: string | null
  phoneNumberId: string
  phoneE164: string | null
  verifiedName: string | null
  qualityRating: string | null
  needsRegistration: boolean
}

export interface MetaTemplateRemote {
  name: string
  status: string
  category: string
  language: string
  reason: string | null
}

export function createMetaGraph(cfg: MetaGraphConfig) {
  const graph = `${(cfg.graphUrl ?? 'https://graph.facebook.com').replace(/\/+$/, '')}/${cfg.graphVersion}`

  async function call<T = Json>(
    method: string,
    path: string,
    token: string | null,
    json?: unknown,
  ): Promise<T> {
    let res: Response
    try {
      res = await request(cfg.fetch, 'Meta Graph', `${graph}${path}`, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        json,
        timeoutMs: 20_000,
      })
    } catch (err) {
      throw new ProviderError('upstream', err instanceof Error ? err.message : String(err), 0)
    }
    const body = await readBody(res)
    if (!res.ok) {
      const e = asObj(asObj(body).error)
      const msg = asStr(e.message) || (typeof body === 'string' ? body : JSON.stringify(body))
      const code = res.status === 401 || e.code === 190 ? 'invalid_credentials' : 'upstream'
      throw new ProviderError(code, `Meta ${res.status}: ${msg.slice(0, 300)}`, res.status)
    }
    return body as T
  }

  return {
    /** WABA a las que el token tiene acceso (`debug_token` con el token de la app). */
    async wabasOfToken(token: string, app: { id: string; secret: string }): Promise<string[]> {
      const q = new URLSearchParams({
        input_token: token,
        access_token: `${app.id}|${app.secret}`,
      })
      const body = await call<Json>('GET', `/debug_token?${q}`, null)
      const data = asObj(body.data)
      if (data.is_valid === false) throw new ProviderError('invalid_credentials', 'Token inválido')
      const ids = new Set<string>()
      for (const s of asList(data.granular_scopes)) {
        const scope = asStr(s.scope)
        if (scope !== 'whatsapp_business_management' && scope !== 'whatsapp_business_messaging')
          continue
        for (const id of Array.isArray(s.target_ids) ? s.target_ids : []) {
          if (typeof id === 'string' && /^\d{5,30}$/.test(id)) ids.add(id)
        }
      }
      return [...ids]
    },

    /** Números de una WABA con su E.164, nombre verificado, calidad y si falta registrarlo. */
    async phonesOfWaba(token: string, wabaId: string): Promise<DiscoveredPhone[]> {
      let wabaName: string | null = null
      try {
        wabaName = asStr((await call<Json>('GET', `/${wabaId}?fields=name`, token)).name) || null
      } catch {
        wabaName = null
      }
      const fields =
        'id,display_phone_number,verified_name,quality_rating,platform_type,code_verification_status'
      const body = await call<Json>('GET', `/${wabaId}/phone_numbers?fields=${fields}`, token)
      return asList(body.data).map((p) => ({
        wabaId,
        wabaName,
        phoneNumberId: asStr(p.id),
        phoneE164: toE164(asStr(p.display_phone_number)),
        verifiedName: asStr(p.verified_name) || null,
        qualityRating: asStr(p.quality_rating) || null,
        needsRegistration: asStr(p.platform_type) !== 'CLOUD_API',
      }))
    },

    /** Datos del número (verificación del token contra ese `phone_number_id`). */
    async phone(token: string, phoneNumberId: string) {
      const body = await call<Json>(
        'GET',
        `/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,platform_type`,
        token,
      )
      return {
        phoneE164: toE164(asStr(body.display_phone_number)),
        verifiedName: asStr(body.verified_name) || null,
        qualityRating: asStr(body.quality_rating) || null,
        needsRegistration: asStr(body.platform_type) !== 'CLOUD_API',
      }
    },

    /** Registra el número en la Cloud API con el PIN de dos pasos (el PIN no se guarda). */
    async register(token: string, phoneNumberId: string, pin: string) {
      await call('POST', `/${phoneNumberId}/register`, token, {
        messaging_product: 'whatsapp',
        pin,
      })
    },

    /** Suscribe la app a la WABA con la URL de webhook de ESA vía (Meta la verifica al instante). */
    async subscribe(token: string, wabaId: string, hook: { url: string; verifyToken: string }) {
      await call('POST', `/${wabaId}/subscribed_apps`, token, {
        override_callback_uri: hook.url,
        verify_token: hook.verifyToken,
      })
    },

    async templates(token: string, wabaId: string): Promise<MetaTemplateRemote[]> {
      const body = await call<Json>(
        'GET',
        `/${wabaId}/message_templates?fields=name,status,category,language,rejected_reason&limit=200`,
        token,
      )
      return asList(body.data).map((t) => ({
        name: asStr(t.name),
        status: asStr(t.status),
        category: asStr(t.category),
        language: asStr(t.language),
        reason:
          asStr(t.rejected_reason) && asStr(t.rejected_reason) !== 'NONE'
            ? asStr(t.rejected_reason)
            : null,
      }))
    },

    async createTemplate(token: string, wabaId: string, spec: Json) {
      await call('POST', `/${wabaId}/message_templates`, token, spec)
    },

    /** Embedded Signup: canjea el código por un token de la empresa. */
    async exchangeCode(code: string, app: { id: string; secret: string }): Promise<string> {
      const q = new URLSearchParams({ client_id: app.id, client_secret: app.secret, code })
      const body = await call<Json>('GET', `/oauth/access_token?${q}`, null)
      const token = asStr(body.access_token)
      if (!token) throw new ProviderError('invalid_credentials', 'Meta no devolvió el token')
      return token
    },
  }
}

export type MetaGraph = ReturnType<typeof createMetaGraph>

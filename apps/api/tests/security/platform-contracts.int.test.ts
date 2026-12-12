import { AI_PROVIDERS, PLATFORM_GET_ROUTE_IO, type RouteIo } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSqlClient } from '../../src/db/client'
import { issuesOf, undeclaredKeys } from '../support/contract-check'
import { seed, urls } from '../support/db/helpers'
import {
  buildIntApp,
  type Client,
  type IntApp,
  ORIGIN,
  TEST_DOMAIN,
  uniq,
} from '../support/int-app'
import { platformAdminClient } from '../support/platform-admin'

/*
 * CONFORMIDAD DE LA CONSOLA DE PLATAFORMA. La matriz de platform.int.test.ts solo
 * comprueba que el superadministrador no reciba 401/403/5xx con ids AL AZAR (los detalles daban
 * 404 y nunca se validaba su respuesta). Aquí cada `GET /platform/*` registrado en la app se pide
 * con ids REALES (inmobiliaria del seed, solicitud, propiedad y archivo) y su `data` se valida
 * contra `PLATFORM_GET_ROUTE_IO` de @inmobiliaria/contracts: sobre exacto, esquema, campos sin
 * contrato y paginación. Nunca 5xx; las que dependen de un proveedor de IA externo sin clave
 * pueden responder un 4xx/503 con el error uniforme.
 */

const REGISTRY = PLATFORM_GET_ROUTE_IO as Readonly<Record<string, RouteIo>>

/** Necesitan la clave de un proveedor de IA externo (las pruebas no tienen ninguna). */
const EXTERNAL_PROVIDER = new Set([
  'GET /platform/ai/providers/:provider/models',
  'GET /platform/ai/providers/:provider/balance',
])

/** Consulta mínima para un 2xx (rutas con parámetros obligatorios). */
const QUERIES: Readonly<Record<string, string>> = {
  'GET /platform/ai/spend': 'from=2026-01-01&to=2026-01-31',
}

let t: IntApp
let owner: ReturnType<typeof createSqlClient>
let platform: Client
const ids: Record<string, string> = {}

beforeAll(async () => {
  t = await buildIntApp({
    BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN,
    AI_SERVICE_URL: 'http://127.0.0.1:9',
  })
  owner = createSqlClient(urls().owner, { max: 1 })
  platform = await platformAdminClient(t, owner)
  const tenant = seed.tenant('andina')
  const [request] = await t.admin<{ id: string }[]>`
    insert into public.partner_requests
      (company_name, nit, contact_name, contact_role, email, phone, cities, property_range,
       site_or_social, message, status, consent_at, ip)
    values ('Conformidad SAS', '900123456-7', 'Marta Gil', 'Gerente',
      ${`conformidad-${uniq()}@${TEST_DOMAIN}`}, '+573005550101', 'Medellín', '21-100',
      'https://instagram.com/x', 'Queremos publicar', 'new', now(), '203.0.113.9')
    returning id`
  const [property] = await t.admin<{ id: string }[]>`
    select id from public.properties where tenant_id = ${tenant} order by created_at, id limit 1`
  const [media] = await t.admin<{ id: string }[]>`
    select id from public.property_media where tenant_id = ${tenant} order by created_at, id limit 1`
  ids.tenants = tenant
  ids['partner-requests'] = request?.id ?? ''
  ids.properties = property?.id ?? ''
  ids.media = media?.id ?? ''
}, 120_000)

afterAll(async () => {
  await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
  await owner.end({ timeout: 5 })
  await t.close()
})

function getRoutes(): string[] {
  const seen = new Set<string>()
  for (const r of t.app.routes) {
    if (r.method === 'GET' && r.path.startsWith('/platform/')) seen.add(`GET ${r.path}`)
  }
  return [...seen].sort()
}

/** Ruta concreta: `:id` según el recurso del segmento anterior; `:provider` = el primero. */
function concrete(key: string): string {
  const pattern = key.slice(4)
  const parts = pattern.split('/')
  const filled = parts.map((part, i) => {
    if (part === ':provider') return AI_PROVIDERS[0]
    if (part !== ':id') return part
    return ids[parts[i - 1] ?? ''] ?? ''
  })
  const query = QUERIES[key]
  return `${filled.join('/')}${query ? `?${query}` : ''}`
}

async function get(path: string) {
  const res = await t.app.request(path, {
    headers: { Origin: ORIGIN, Cookie: platform.cookie },
  })
  const type = res.headers.get('content-type') ?? ''
  const text = await res.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // no JSON (miniatura)
  }
  return { status: res.status, type, body }
}

describe('consola de plataforma: contratos de las lecturas', () => {
  it('toda ruta GET de /platform declara su respuesta (y no sobran entradas)', () => {
    const routes = getRoutes()
    expect(routes.length).toBeGreaterThan(15)
    expect(routes.filter((k) => !REGISTRY[k])).toEqual([])
    expect(Object.keys(REGISTRY).filter((k) => !routes.includes(k))).toEqual([])
  })

  it('superadministrador con ids reales: cada respuesta cumple su contrato y ninguna da 5xx', async () => {
    const failures: string[] = []
    let validated = 0
    /** Sin 2xx por falta de clave del proveedor (para el informe). */
    const skipped: string[] = []
    for (const key of getRoutes()) {
      const response = REGISTRY[key]?.response
      const path = concrete(key)
      const r = await get(path)
      if (r.status >= 500 && !(EXTERNAL_PROVIDER.has(key) && r.status === 503)) {
        failures.push(`${key} → ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`)
        continue
      }
      if (response?.kind !== 'json') continue
      if (r.status < 200 || r.status >= 300) {
        const body = r.body as { success?: boolean; error?: { code?: string } } | null
        if (!EXTERNAL_PROVIDER.has(key)) failures.push(`${key} → ${r.status} (se esperaba 2xx)`)
        else if (body?.success !== false || !body.error?.code)
          failures.push(`${key} → ${r.status} sin el error uniforme`)
        else skipped.push(`${key} → ${r.status} ${body.error.code}`)
        continue
      }
      const env = r.body as Record<string, unknown> | null
      const envKeys = env && typeof env === 'object' ? Object.keys(env).sort() : []
      if (env?.success !== true || envKeys.join(',') !== 'data,success') {
        failures.push(`${key}: sobre inválido (${envKeys.join(',')})`)
        continue
      }
      const parsed = response.schema.safeParse(env.data)
      validated++
      if (!parsed.success) {
        failures.push(`${key}: fuera de contrato → ${issuesOf(parsed.error)}`)
        continue
      }
      const extra = undeclaredKeys(env.data, parsed.data)
      if (extra.length) failures.push(`${key}: campos sin contrato ${extra.join(', ')}`)
      if (response.paginated) {
        const sep = path.includes('?') ? '&' : '?'
        const p2 = await get(`${path}${sep}page=2&pageSize=1`)
        const d2 = (p2.body as { data?: { page: number; pageSize: number } })?.data
        if (p2.status !== 200 || !response.schema.safeParse(d2).success || d2?.page !== 2)
          failures.push(`${key} (página 2): ${p2.status}`)
      }
    }
    console.info(
      `[conformidad /platform] ${getRoutes().length} rutas GET, ${validated} validadas; sin clave: ${skipped.join(' | ') || 'ninguna'}`,
    )
    expect(failures).toEqual([])
    expect(validated).toBeGreaterThan(12)
  }, 120_000)
})

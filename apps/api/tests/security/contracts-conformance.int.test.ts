import {
  type ApiKeyCreated,
  decideAccess,
  EXTERNAL_SYNC_PROVIDERS,
  INTEGRATION_KINDS,
  isRedacted,
  paginatedSchema,
  publicApiOperationForRoute,
  routePermission,
  type UserRole,
  userRefSchema,
} from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED_PASSWORDS, SEED_TENANTS } from '../../src/db/seed/data'
import { issuesOf, undeclaredKeys } from '../support/contract-check'
import { seed } from '../support/db/helpers'
import { buildIntApp, Client, type IntApp, ORIGIN } from '../support/int-app'
import {
  GET_ROUTE_CONTRACTS,
  isConformanceRoute,
  type RouteContract,
} from '../support/route-contracts'

/*
 * CONFORMIDAD DE CONTRATOS (tarea 7.6). Recorre TODAS las rutas GET de /v1, /public y /health
 * registradas en la app (`app.routes`, nada de listas fijas) con los datos del SEED (2
 * inmobiliarias) y con cada actor: admin, agent, read_only (sesión) y API key read/write. Cada
 * respuesta 2xx se valida contra su esquema de @inmobiliaria/contracts declarado en
 * `tests/support/route-contracts.ts`:
 *   - sobre exacto `{ success: true, data }`;
 *   - `data` cumple el esquema Y no trae campos que el esquema no declare (Zod los descartaría
 *     en silencio: un campo sin contrato es un campo que la web usa sin tipo);
 *   - listas paginadas: totales coherentes y página 2 con pageSize=1;
 *   - redacción por rol: read_only nunca recibe teléfonos/correos en claro, el asesor no ve
 *     detalles técnicos del canal de WhatsApp;
 *   - API key: además cumple el contrato PÚBLICO de la operación;
 *   - aislamiento: la respuesta nunca menciona el id de la otra inmobiliaria.
 * Una ruta GET sin contrato declarado hace fallar el test (igual que una sin permiso).
 * Solo lecturas: no modifica el seed salvo crear (y borrar al final) las API keys de prueba.
 */

type SessionActor = 'admin' | 'agent' | 'read_only'
type Actor = SessionActor | 'api_key_read' | 'api_key_write' | 'anonymous'
type TenantKey = 'andina' | 'caribe'
const TENANTS: TenantKey[] = ['andina', 'caribe']
const SESSION_ACTORS: SessionActor[] = ['admin', 'agent', 'read_only']
const V1_ACTORS: Actor[] = [...SESSION_ACTORS, 'api_key_read', 'api_key_write']

interface TenantCtx {
  key: TenantKey
  id: string
  slug: string
  clients: Record<SessionActor, Client>
  apiKeys: { read: string; write: string }
  apiKeyIds: string[]
  /** Ids del seed por segmento de ruta (`properties` → id de una propiedad del tenant). */
  ids: Record<string, string>
}

let t: IntApp
const ctx: Partial<Record<TenantKey, TenantCtx>> = {}
let getRoutes: string[] = []

/** Ruta (`GET /v1/x/:id`) → tabla de la que sale su `:id`. */
const ID_TABLE: Record<string, string> = {
  properties: 'properties',
  owners: 'owners',
  leads: 'leads',
  conversations: 'conversations',
  escalations: 'escalations',
  appointments: 'appointments',
  documents: 'documents',
  users: 'users',
  // `/v1/team/:id/availability` (agenda de un asesor = un usuario del equipo).
  team: 'users',
  'webhook-endpoints': 'webhook_endpoints',
  // importaciones masivas.
  imports: 'data_imports',
  // `/v1/assistant/versions/:id` (versiones del asistente).
  assistant: 'assistant_config_versions',
  whatsapp: 'whatsapp_channels',
  // `/v1/channels/:id`: misma tabla que los canales de WhatsApp.
  channels: 'whatsapp_channels',
  // `/v1/whatsapp/numbers/:id` (bandejas); su `:routeId` es la vía (`whatsapp`).
  'whatsapp-numbers': 'whatsapp_numbers',
  // `/v1/inbox/:id` es el id de una conversación (con mensajes, abajo).
  inbox: 'conversations',
}

async function firstId(table: string, tenantId: string, where = 'true'): Promise<string | null> {
  const [row] = await t.su.unsafe(
    `select id from public.${table} where tenant_id = $1 and ${where} order by created_at, id limit 1`,
    [tenantId],
  )
  return row?.id ? String(row.id) : null
}

async function loadIds(tenantId: string): Promise<Record<string, string>> {
  const ids: Record<string, string> = {}
  for (const [segment, table] of Object.entries(ID_TABLE)) {
    const id = await firstId(table, tenantId)
    if (id) ids[segment] = id
  }
  // Propiedad activa (visible en el catálogo público) con fotos y propietario.
  const active = await firstId('properties', tenantId, `status = 'active' and owner_id is not null`)
  if (active) ids.properties = active
  const lead = await firstId('leads', tenantId, `id in (select lead_id from public.conversations)`)
  if (lead) ids.leads = lead
  // la de un CONTACTO (las de grupo van en `groups`, abajo).
  const conv = await firstId(
    'conversations',
    tenantId,
    `lead_id is not null and id in (select conversation_id from public.messages)`,
  )
  if (conv) {
    ids.conversations = conv
    ids.inbox = conv
    const [m] = await t.su.unsafe(
      'select id from public.messages where conversation_id = $1 limit 1',
      [conv],
    )
    if (m?.id) ids.messageId = String(m.id)
  }
  const media = await firstId('property_media', tenantId)
  if (media) ids.mediaId = media
  // `/v1/inbox/groups/:id` es la conversación de un grupo (seed: el grupo de ejemplo).
  const group = await firstId('conversations', tenantId, 'group_id is not null')
  if (group) ids.groups = group
  // un chat del copiloto (seed: el grupo de la inmobiliaria).
  const [chat] = await t.su.unsafe(
    'select chat from public.copilot_messages where tenant_id = $1 order by created_at limit 1',
    [tenantId],
  )
  if (chat?.chat) ids.copilotChat = String(chat.chat)
  return ids
}

/** Variantes concretas de una ruta para un tenant (una por valor de `:kind`). */
function concretePaths(pattern: string, c: TenantCtx, contract: RouteContract): string[] {
  // `/v1/integrations/sync/properties/:id` lleva el id de una propiedad.
  const segment =
    pattern.startsWith('/public/') || pattern.includes('/sync/properties/')
      ? 'properties'
      : pattern.startsWith('/v1/whatsapp/numbers/')
        ? 'whatsapp-numbers'
        : pattern.startsWith('/v1/inbox/groups/')
          ? 'groups'
          : // ¿el cliente (lead) es del equipo del copiloto?
            pattern.includes('/copilot/history/lead/')
            ? 'leads'
            : (pattern.split('/')[2] ?? '')
  const fill = (kind?: string) =>
    pattern.replace(/:(\w+)/g, (_, name: string) => {
      if (name === 'slug') return c.slug
      if (name === 'kind') return kind ?? ''
      if (name === 'messageId') return c.ids.messageId ?? ''
      if (name === 'routeId') return c.ids.whatsapp ?? ''
      if (name === 'id') return c.ids[segment] ?? ''
      return ''
    })
  const query =
    contract.kind === 'json' && contract.query
      ? `?${contract.query
          .replace('{mediaId}', c.ids.mediaId ?? '')
          .replace('{propertyId}', c.ids.properties ?? '')
          .replace('{copilotChat}', encodeURIComponent(c.ids.copilotChat ?? ''))}`
      : ''
  // la sincronización (`/:kind/sync`) solo existe para Wasi y Notion.
  const kinds: (string | undefined)[] = pattern.includes(':kind')
    ? pattern.endsWith('/:kind/sync')
      ? [...EXTERNAL_SYNC_PROVIDERS]
      : [...INTEGRATION_KINDS]
    : [undefined]
  return kinds.map((k) => `${fill(k)}${query}`)
}

interface Raw {
  status: number
  type: string
  body: unknown
}

async function request(actor: Actor, c: TenantCtx | null, path: string): Promise<Raw> {
  const headers: Record<string, string> = { Origin: ORIGIN }
  if (c && actor === 'api_key_read') headers.Authorization = `Bearer ${c.apiKeys.read}`
  else if (c && actor === 'api_key_write') headers.Authorization = `Bearer ${c.apiKeys.write}`
  else if (c && (SESSION_ACTORS as Actor[]).includes(actor))
    headers.Cookie = c.clients[actor as SessionActor].cookie
  const res = await t.app.request(path, { method: 'GET', headers })
  const type = res.headers.get('content-type') ?? ''
  if (type.includes('text/event-stream')) {
    await res.body?.cancel()
    return { status: res.status, type, body: null }
  }
  const text = await res.text()
  let body: unknown = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    // no JSON
  }
  return { status: res.status, type, body }
}

/** Valores de contacto en claro que read_only no debe recibir. */
function leakedContacts(value: unknown, path = 'data'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leakedContacts(v, `${path}[${i}]`))
  if (!value || typeof value !== 'object') return []
  const out: string[] = []
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if ((k === 'phone' || k === 'phoneNumber' || k === 'email') && typeof v === 'string' && v) {
      if (!isRedacted(v)) out.push(`${path}.${k}`)
    } else if (k === 'contactPhones' && Array.isArray(v) && v.length > 0) {
      out.push(`${path}.${k}`)
    } else {
      out.push(...leakedContacts(v, `${path}.${k}`))
    }
  }
  return out
}

/** Campos técnicos del canal que el asesor no debe ver (FIELD_POLICY.whatsapp.agent). */
function leakedChannelDetails(value: unknown, path = 'data'): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => leakedChannelDetails(v, `${path}[${i}]`))
  if (!value || typeof value !== 'object') return []
  const out: string[] = []
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === 'webhookUrl' && typeof v === 'string' && v) out.push(`${path}.${k}`)
    else if ((k === 'externalId' || k === 'lastError') && v !== null) out.push(`${path}.${k}`)
    else out.push(...leakedChannelDetails(v, `${path}.${k}`))
  }
  return out
}

function canSee(actor: Actor, pattern: string): boolean {
  if (actor === 'anonymous') return false
  const permission = routePermission('GET', pattern)
  if (!permission) return false
  let role: UserRole
  if (actor === 'api_key_read' || actor === 'api_key_write') {
    if (!publicApiOperationForRoute('GET', pattern)) return false
    role = actor === 'api_key_read' ? 'read_only' : 'agent'
  } else role = actor
  return decideAccess(role, permission) === 'allow'
}

beforeAll(async () => {
  // Sin red: geocodificación apagada (respuesta "no disponible" con el mismo contrato) e IA en
  // un puerto cerrado (el monitor la reporta como no alcanzable sin esperar un DNS).
  t = await buildIntApp({ GEO_ENABLED: 'false', AI_SERVICE_URL: 'http://127.0.0.1:9' })
  for (const key of TENANTS) {
    const def = SEED_TENANTS.find((s) => s.key === key)
    if (!def) throw new Error(`tenant del seed inexistente: ${key}`)
    const clients = {} as Record<SessionActor, Client>
    for (const role of SESSION_ACTORS) {
      const user = def.users.find((u) => u.role === role)
      if (!user) throw new Error(`usuario ${role} inexistente en ${key}`)
      clients[role] = new Client(t.app)
      await clients[role].signIn(user.email, SEED_PASSWORDS[role])
    }
    const apiKeys = { read: '', write: '' }
    const apiKeyIds: string[] = []
    for (const scope of ['read', 'write'] as const) {
      const res = await clients.admin.post<ApiKeyCreated>('/v1/api-keys', {
        name: `conformidad ${scope}`,
        scopes: [scope],
      })
      if (res.status !== 201) throw new Error(`api key: ${JSON.stringify(res.body)}`)
      apiKeys[scope] = res.body.data.key
      apiKeyIds.push(res.body.data.id)
    }
    const id = seed.tenant(key)
    ctx[key] = { key, id, slug: def.slug, clients, apiKeys, apiKeyIds, ids: await loadIds(id) }
  }
  const seen = new Set<string>()
  for (const r of t.app.routes) {
    if (r.method !== 'GET' || !isConformanceRoute(r.path)) continue
    seen.add(`GET ${r.path}`)
  }
  getRoutes = [...seen].sort()
}, 120_000)

afterAll(async () => {
  for (const c of Object.values(ctx)) {
    for (const id of c.apiKeyIds) await c.clients.admin.del(`/v1/api-keys/${id}`)
  }
  await t.close()
})

describe('conformidad de contratos de las rutas GET', () => {
  it('el verificador detecta campos sin contrato, contactos en claro y detalles del canal', () => {
    const schema = paginatedSchema(userRefSchema)
    const raw = {
      items: [{ id: seed.tenant('andina'), fullName: 'A', avatarUrl: null, secreto: 1 }],
      total: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    }
    const parsed = schema.parse(raw)
    expect(undeclaredKeys(raw, parsed)).toEqual(['data.items[].secreto'])
    expect(leakedContacts({ a: [{ phone: '+573001112233', email: 'x•••@•••' }] })).toEqual([
      'data.a[0].phone',
    ])
    expect(leakedContacts({ contactPhones: [{ phone: '+57•••••••33' }] })).toEqual([
      'data.contactPhones',
    ])
    expect(
      leakedChannelDetails({ items: [{ webhookUrl: '', externalId: 'x', lastError: null }] }),
    ).toEqual(['data.items[0].externalId'])
  })

  it('toda ruta GET de /v1, /public y /health declara su contrato (y no sobran entradas)', () => {
    expect(getRoutes.length).toBeGreaterThan(55)
    const missing = getRoutes.filter((k) => !GET_ROUTE_CONTRACTS[k])
    const stale = Object.keys(GET_ROUTE_CONTRACTS).filter((k) => !getRoutes.includes(k))
    expect(missing, 'rutas GET sin contrato en tests/support/route-contracts.ts').toEqual([])
    expect(stale, 'contratos de rutas que ya no existen').toEqual([])
  })

  it('cada respuesta 2xx de cada actor y tenant cumple su contrato', async () => {
    const failures: string[] = []
    const okRoutes = new Set<string>()
    /** Rutas con al menos un 2xx validado, por actor (para el informe). */
    const perActor: Partial<Record<Actor, Set<string>>> = {}
    let validated = 0
    const tenants = TENANTS.map((k) => ctx[k] as TenantCtx)

    for (const key of getRoutes) {
      const contract = GET_ROUTE_CONTRACTS[key]
      if (!contract) continue
      const pattern = key.slice(4)
      const isPublic = !pattern.startsWith('/v1/') || pattern === '/v1/openapi.json'

      if (contract.kind === 'protocol') {
        okRoutes.add(key)
        continue
      }
      if (contract.kind === 'stream') {
        const r = await request('admin', tenants[0] ?? null, pattern)
        if (r.status !== 200 || !r.type.includes('text/event-stream'))
          failures.push(`${key}: ${r.status} ${r.type} (se esperaba SSE)`)
        else okRoutes.add(key)
        continue
      }

      const actors: Actor[] = isPublic ? ['anonymous'] : V1_ACTORS
      // Pública con query de ids (`/public/portal/saved?ids={propertyId}`): con los datos de cada tenant.
      const withIds = contract.kind === 'json' && contract.query !== undefined
      const scopes: (TenantCtx | null)[] =
        pattern.includes(':slug') || !isPublic || withIds ? tenants : [null]
      for (const c of scopes) {
        const other = c ? tenants.find((x) => x.key !== c.key) : undefined
        for (const actor of actors) {
          if (!isPublic && !canSee(actor, pattern)) continue
          const paths = c ? concretePaths(pattern, c, contract) : [pattern]
          for (const path of paths) {
            const label = `${actor}@${c?.key ?? 'público'} GET ${path}`
            const r = await request(actor, c, path)
            if (r.status < 200 || r.status >= 300) {
              const body = r.body as { success?: boolean; error?: { code?: string } } | null
              if (!contract.no2xx)
                failures.push(`${label} → ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`)
              else if (r.status >= 500 && r.status !== 503)
                failures.push(`${label} → ${r.status} (no2xx admite solo 4xx/503)`)
              else if (body?.success !== false || !body.error?.code)
                failures.push(`${label} → error sin el sobre uniforme`)
              continue
            }
            if (!r.type.includes('application/json')) {
              failures.push(`${label}: content-type ${r.type}`)
              continue
            }
            let data: unknown = r.body
            if (!contract.raw) {
              const env = r.body as Record<string, unknown> | null
              const envKeys = env && typeof env === 'object' ? Object.keys(env).sort() : []
              if (env?.success !== true || envKeys.join(',') !== 'data,success') {
                failures.push(`${label}: sobre inválido (${envKeys.join(',')})`)
                continue
              }
              data = env.data
            }
            const parsed = contract.schema.safeParse(data)
            validated++
            if (!parsed.success) {
              failures.push(`${label}: fuera de contrato → ${issuesOf(parsed.error)}`)
              continue
            }
            const extra = undeclaredKeys(data, parsed.data)
            if (extra.length) failures.push(`${label}: campos sin contrato ${extra.join(', ')}`)

            if (contract.paginated) {
              const p = data as {
                items: unknown[]
                total: number
                page: number
                pageSize: number
                totalPages: number
              }
              if (p.items.length > p.pageSize || p.totalPages !== Math.ceil(p.total / p.pageSize))
                failures.push(`${label}: paginación incoherente`)
              const sep = path.includes('?') ? '&' : '?'
              const p2 = await request(actor, c, `${path}${sep}page=2&pageSize=1`)
              const d2 = (p2.body as { data?: typeof p })?.data
              const parsed2 = contract.schema.safeParse(d2)
              if (p2.status !== 200 || !parsed2.success || !d2)
                failures.push(`${label} (página 2): ${p2.status}`)
              else if (
                d2.page !== 2 ||
                d2.pageSize !== 1 ||
                d2.total !== p.total ||
                d2.items.length !== (p.total >= 2 ? 1 : 0)
              )
                failures.push(
                  `${label} (página 2): totales ${JSON.stringify({ ...d2, items: d2.items.length })}`,
                )
            }

            if (actor === 'read_only' || actor === 'api_key_read') {
              const leaks = leakedContacts(data)
              if (leaks.length)
                failures.push(`${label}: contacto en claro ${leaks.slice(0, 3).join(', ')}`)
            }
            if (actor === 'agent' && pattern.startsWith('/v1/whatsapp/')) {
              const leaks = leakedChannelDetails(data)
              if (leaks.length)
                failures.push(`${label}: detalle técnico del canal ${leaks.join(', ')}`)
            }
            if (actor.startsWith('api_key')) {
              const op = publicApiOperationForRoute('GET', pattern)
              const pub = op?.response.safeParse(data)
              if (!pub?.success) failures.push(`${label}: fuera del contrato público`)
              else {
                const extraPub = undeclaredKeys(data, pub.data)
                if (extraPub.length)
                  failures.push(
                    `${label}: campos fuera del contrato público ${extraPub.join(', ')}`,
                  )
              }
            }
            if (other && JSON.stringify(data).includes(other.id))
              failures.push(`${label}: la respuesta menciona a la otra inmobiliaria`)
            okRoutes.add(key)
            perActor[actor] = (perActor[actor] ?? new Set()).add(key)
          }
        }
      }
    }

    const without2xx = getRoutes.filter((k) => {
      const c = GET_ROUTE_CONTRACTS[k]
      return !okRoutes.has(k) && !(c?.kind === 'json' && c.no2xx)
    })
    console.info(
      `[conformidad] ${getRoutes.length} rutas GET, ${validated} respuestas validadas, ${okRoutes.size} rutas con 2xx`,
    )
    console.info(
      `[conformidad] rutas validadas por actor: ${Object.entries(perActor)
        .map(([a, set]) => `${a}=${set.size}`)
        .join(', ')}`,
    )
    expect(failures).toEqual([])
    expect(without2xx, 'rutas sin ninguna respuesta 2xx (añade datos o declara no2xx)').toEqual([])
  }, 300_000)
})

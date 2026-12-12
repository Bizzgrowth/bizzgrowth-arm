import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import pino from 'pino'
import { createApp } from '../../src/app'
import { createDeps } from '../../src/bootstrap'
import type { Constants } from '../../src/config/constants'
import { createSqlClient } from '../../src/db/client'
import { createMemoryTransport } from '../../src/integrations/email'
import { createLocalStorage } from '../../src/integrations/storage/local'
import { loadTestEnv, testEnv } from '../../src/test-env'
import { urls as urlsDelTrabajador } from './db/helpers'

export const ORIGIN = testEnv.PUBLIC_APP_URL

/**
 * App completa contra la base de prueba (`inmobiliaria_test`, creada por globalSetup):
 * correo en memoria (outbox), storage local en un directorio temporal y rate limit apagado.
 */
export async function buildIntApp(
  env: Record<string, string> = {},
  opts: { noEmail?: boolean; constants?: Partial<Constants> } = {},
) {
  const urls = urlsDelTrabajador()
  const storageRoot = await mkdtemp(path.join(tmpdir(), 'inmo-api-test-'))
  const mail = createMemoryTransport()
  const config = loadTestEnv(
    {
      DATABASE_URL: urls.app,
      DATABASE_ADMIN_URL: urls.admin,
      RATE_LIMIT_ENABLED: 'false',
      ...env,
    },
    opts.constants,
  )
  const { deps, close } = createDeps(config, pino({ level: 'silent' }), {
    emailTransport: opts.noEmail ? null : mail.transport,
    storage: createLocalStorage({ root: storageRoot, publicUrl: '/media' }),
    pool: { app: 5, admin: 3 },
  })
  const app = createApp(deps)
  // Cliente con superusuario para preparar escenarios (planes, limpieza).
  const su = createSqlClient(urls.superuser, { max: 1 })
  const admin = createSqlClient(urls.admin, { max: 2 })
  return {
    app,
    deps,
    outbox: mail.outbox,
    storageRoot,
    su,
    admin,
    async close() {
      await close()
      await Promise.all([su.end({ timeout: 5 }), admin.end({ timeout: 5 })])
      await rm(storageRoot, { recursive: true, force: true })
    },
  }
}

export type IntApp = Awaited<ReturnType<typeof buildIntApp>>

export interface ApiResponse<T = unknown> {
  status: number
  headers: Headers
  body: { success: boolean; data: T; error: { code: string; message: string; details?: unknown } }
}

/** Cliente HTTP con "cookie jar" (sesión de Better Auth) sobre `app.request`. */
export class Client {
  cookie = ''
  constructor(private readonly app: IntApp['app']) {}

  async call<T = unknown>(
    method: string,
    url: string,
    opts: {
      json?: unknown
      form?: FormData
      /** Cuerpo binario tal cual (p. ej. partes de una subida tus). */
      raw?: Uint8Array
      headers?: Record<string, string>
    } = {},
  ): Promise<ApiResponse<T>> {
    const headers: Record<string, string> = { Origin: ORIGIN, ...opts.headers }
    if (this.cookie) headers.Cookie = this.cookie
    let body: string | FormData | Uint8Array | undefined
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json'
      body = JSON.stringify(opts.json)
    } else if (opts.form) {
      body = opts.form
    } else if (opts.raw) {
      body = opts.raw
    }
    const res = await this.app.request(url, { method, headers, body })
    this.absorb(res.headers)
    const text = await res.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }
    return { status: res.status, headers: res.headers, body: parsed as ApiResponse<T>['body'] }
  }

  get = <T = unknown>(url: string) => this.call<T>('GET', url)
  post = <T = unknown>(url: string, json?: unknown) =>
    this.call<T>('POST', url, { json: json ?? {} })
  patch = <T = unknown>(url: string, json: unknown) => this.call<T>('PATCH', url, { json })
  put = <T = unknown>(url: string, json: unknown) => this.call<T>('PUT', url, { json })
  del = <T = unknown>(url: string) => this.call<T>('DELETE', url)

  /** Guarda/actualiza cookies de `Set-Cookie` (borradas si Max-Age=0). */
  absorb(headers: Headers) {
    const jar = new Map(
      this.cookie
        .split('; ')
        .filter(Boolean)
        .map((kv) => [kv.split('=')[0] ?? '', kv] as const),
    )
    for (const sc of headers.getSetCookie()) {
      const [pair] = sc.split(';')
      if (!pair) continue
      const name = pair.split('=')[0] ?? ''
      if (/max-age=0/i.test(sc) || pair.endsWith('=')) jar.delete(name)
      else jar.set(name, pair)
    }
    this.cookie = [...jar.values()].join('; ')
  }

  async signIn(email: string, password: string) {
    const res = await this.call('POST', '/auth/sign-in/email', { json: { email, password } })
    if (res.status !== 200)
      throw new Error(`login falló (${res.status}): ${JSON.stringify(res.body)}`)
    return res
  }
}

/** Datos únicos por ejecución para no chocar entre pruebas. */
export const uniq = () => Math.random().toString(36).slice(2, 8)
export const TEST_DOMAIN = 'api-test.test'
export const PASSWORD = 'Faro-Verde-Montana-2026'

/** Registra una inmobiliaria nueva y devuelve el cliente ya autenticado como su admin. */
export async function registerTenant(app: IntApp['app'], name = `Inmobiliaria Prueba ${uniq()}`) {
  const c = new Client(app)
  const email = `admin-${uniq()}@${TEST_DOMAIN}`
  const res = await c.post<{ tenantId: string; tenantSlug: string; userId: string }>(
    '/auth/register-tenant',
    {
      tenantName: name,
      fullName: 'Admin Prueba',
      email,
      phone: '300 555 0101',
      password: PASSWORD,
    },
  )
  if (res.status !== 201) throw new Error(`registro falló: ${JSON.stringify(res.body)}`)
  return { client: c, email, ...res.body.data }
}

/** Borra los tenants y usuarios creados por las pruebas de la API. */
export async function cleanupTestData(admin: IntApp['admin']) {
  await admin`delete from public.tenants where id in (
    select tenant_id from public.users where email like ${`%@${TEST_DOMAIN}`})`
  await admin`delete from auth."user" where email like ${`%@${TEST_DOMAIN}`}`
}

/** Extrae el token de un enlace `/reset-password?token=…` del último correo a `to`. */
export function tokenFromOutbox(outbox: IntApp['outbox'], to: string): string {
  const mail = [...outbox].reverse().find((m) => m.to === to)
  if (!mail) throw new Error(`sin correo para ${to}`)
  const m = /[?&]token=([^&\s"]+)/.exec(mail.text)
  if (!m?.[1]) throw new Error('correo sin token')
  return decodeURIComponent(m[1])
}

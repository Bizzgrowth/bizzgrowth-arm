import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PARTNER_LIMITS } from '../../../src/modules/public/abuse'
import { buildIntApp, type IntApp, ORIGIN, TEST_DOMAIN, uniq } from '../../support/int-app'

/*
 * "Publica con nosotros": solicitud de inmobiliaria SIN cuenta. Tabla de plataforma
 * (solo app_admin), respuesta idéntica (bot, repetida o nueva), aviso opcional por correo y
 * límite por IP. El registro público sigue cerrado (404 genérico, ver auth.int.test.ts).
 */
let t: IntApp
const PLATFORM = `plataforma@${TEST_DOMAIN}`

const body = (over: Record<string, unknown> = {}) => ({
  companyName: `Inmobiliaria Solicitud ${uniq()}`,
  nit: '900.123.456-7',
  contactName: 'Laura Gómez',
  contactRole: 'Gerente comercial',
  email: `solicitud-${uniq()}@${TEST_DOMAIN}`,
  phone: '+57 300 555 0199',
  cities: 'Medellín, Envigado',
  propertyRange: '21-100',
  siteOrSocial: 'instagram.com/inmo',
  message: 'Queremos publicar nuestros apartamentos.',
  consent: true,
  ...over,
})

function post(json: unknown, ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`) {
  return t.app.request('/public/portal/partner-requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, origin: ORIGIN },
    body: JSON.stringify(json),
  })
}

const rowsFor = (email: string) =>
  t.admin<{ status: string; company_name: string; phone: string; consent_at: Date }[]>`
    select status, company_name, phone, consent_at from public.partner_requests where email = ${email}`

beforeAll(async () => {
  t = await buildIntApp(
    { PLATFORM_CONTACT_EMAIL: PLATFORM, RATE_LIMIT_ENABLED: 'true' },
    { constants: { RATE_LIMIT_MAX: 1000 } },
  )
})
afterAll(async () => {
  // app_admin no puede borrar solicitudes (0031): la limpieza de la prueba va como superusuario.
  await t.su`delete from public.partner_requests where email like ${`%@${TEST_DOMAIN}`}`
  await t.close()
})

describe('solicitudes de inmobiliarias (sin cuenta)', () => {
  it('guarda la solicitud como "new", audita y avisa a la plataforma; no crea usuario ni inmobiliaria', async () => {
    const b = body()
    const res = await post(b)
    expect(res.status).toBe(202)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toEqual({ success: true, data: { received: true } })
    const rows = await rowsFor(b.email)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      status: 'new',
      company_name: b.companyName,
      phone: '+573005550199',
    })
    expect(rows[0]?.consent_at).toBeInstanceOf(Date)
    const [user] =
      await t.admin`select count(*)::int as n from auth."user" where email = ${b.email}`
    expect(user?.n).toBe(0)
    const [audit] = await t.admin`
      select count(*)::int as n from public.audit_log where action = 'partner_request.created'
        and tenant_id is null and created_at > now() - interval '1 minute'`
    expect(audit?.n).toBeGreaterThan(0)
    // El aviso sale en segundo plano.
    await expect
      .poll(() => t.outbox.some((m) => m.to === PLATFORM && m.subject.includes(b.companyName)))
      .toBe(true)
  })

  it('misma respuesta para el bot (campo trampa) y para la repetida; ninguna crea filas', async () => {
    const bot = body({ website: 'http://spam.example' })
    const resBot = await post(bot)
    expect(resBot.status).toBe(202)
    expect(await rowsFor(bot.email)).toHaveLength(0)

    const b = body()
    expect((await post(b)).status).toBe(202)
    const again = await post({ ...b, companyName: 'Otra vez' })
    expect(again.status).toBe(202)
    expect(await again.json()).toEqual({ success: true, data: { received: true } })
    expect(await rowsFor(b.email)).toHaveLength(1)
  })

  it('valida: consentimiento obligatorio, correo, NIT y rango', async () => {
    for (const bad of [
      body({ consent: false }),
      body({ email: 'no-es-correo' }),
      body({ nit: 'abc' }),
      body({ propertyRange: '9999' }),
      body({ password: undefined, companyName: '' }),
    ]) {
      const res = await post(bad)
      expect(res.status).toBe(400)
    }
  })

  it('límite por IP: la cuarta solicitud en una hora recibe 429', async () => {
    const ip = '203.0.113.77'
    for (let i = 0; i < 3; i++) expect((await post(body(), ip)).status).toBe(202)
    expect((await post(body(), ip)).status).toBe(429)
  })

  it('SEC-47/49: rotar direcciones dentro del mismo /64 no da cupo nuevo', async () => {
    const ips = ['2001:db8:77::1', '2001:db8:77::2', '2001:db8:77::3', '2001:db8:77::4']
    const statuses: number[] = []
    for (const ip of ips) statuses.push((await post(body(), ip)).status)
    expect(statuses).toEqual([202, 202, 202, 429])
  })

  it('SEC-49: cuerpo de más de 32 KB → 413 sin guardar nada', async () => {
    const b = body({ message: 'x'.repeat(40 * 1024) })
    const res = await post(b)
    expect(res.status).toBe(413)
    expect(await rowsFor(b.email)).toHaveLength(0)
  })

  it('tabla de plataforma: ni app_user, ni app_public, ni app_report la ven; RLS forzada', async () => {
    const [row] = await t.su<
      {
        app_user: boolean
        app_public: boolean
        app_report: boolean
        app_admin: boolean
        rls: boolean
      }[]
    >`
      select has_table_privilege('app_user', 'public.partner_requests', 'select') as app_user,
             has_table_privilege('app_public', 'public.partner_requests', 'select') as app_public,
             has_table_privilege('app_report', 'public.partner_requests', 'select') as app_report,
             has_table_privilege('app_admin', 'public.partner_requests', 'insert') as app_admin,
             c.relforcerowsecurity as rls
        from pg_class c where c.oid = 'public.partner_requests'::regclass`
    expect(row).toEqual({
      app_user: false,
      app_public: false,
      app_report: false,
      app_admin: true,
      rls: true,
    })
  })

  // Al final: agota el cupo global de la hora (las anteriores ya gastaron parte).
  it('SEC-49: tope global por hora aunque cada solicitud venga de una IP distinta', async () => {
    const max = PARTNER_LIMITS.globalHourly.capacity
    const statuses: number[] = []
    for (let i = 0; i <= max && statuses.at(-1) !== 429; i++) {
      statuses.push((await post(body(), `192.0.2.${(i % 250) + 1}`)).status)
    }
    expect(statuses.at(-1)).toBe(429)
    expect(statuses.filter((s) => s === 202).length).toBeLessThanOrEqual(max)
  })
})

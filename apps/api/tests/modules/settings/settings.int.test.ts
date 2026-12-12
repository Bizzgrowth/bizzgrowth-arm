import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  ASSISTANT_FIELDS_MOVED_MESSAGE,
  type Tenant,
  type TenantLogoResult,
  tenantSchema,
} from '@inmobiliaria/contracts'
import pino from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Scope } from '../../../src/lib/scope'
import { generateBotPrompt } from '../../../src/modules/settings/service'
import {
  buildIntApp,
  type Client,
  cleanupTestData,
  type IntApp,
  registerTenant,
  uniq,
} from '../../support/int-app'
import { addMember } from '../users/team.test-helper'

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
let B: Awaited<ReturnType<typeof registerTenant>>
let agentA: Client
let readerA: Client

const PNG = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  ),
)

async function uploadLogo(c: Client, bytes: Uint8Array, type: string, name = 'logo.png') {
  const form = new FormData()
  form.set('file', new File([bytes], name, { type }))
  return c.call<{ logoUrl: string }>('POST', '/v1/tenant/logo', { form })
}

const fileOf = (url: string) =>
  path.join(t.storageRoot, (url.split('?')[0] ?? '').replace(/^\/media\//, ''))
/** Sin la firma de la URL privada (`?exp=&sig=`, cambia con el tiempo). */
const unsigned = (url: string | null | undefined) => url?.split('?')[0] ?? null

beforeAll(async () => {
  t = await buildIntApp()
  A = await registerTenant(t.app, `Ajustes A ${uniq()}`)
  B = await registerTenant(t.app, `Ajustes B ${uniq()}`)
  agentA = (await addMember(t, A.client, 'agent')).client
  readerA = (await addMember(t, A.client, 'read_only')).client
})
afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('GET /v1/tenant', () => {
  it('admin y agente leen su tenant; read_only no ve la configuración (404 genérico)', async () => {
    const hidden = await readerA.get<Tenant>('/v1/tenant')
    expect(hidden.status).toBe(404)
    expect(hidden.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Recurso no encontrado' },
    })
    const res = await agentA.get<Tenant>('/v1/tenant')
    expect(res.status).toBe(200)
    const tenant = tenantSchema.parse(res.body.data)
    expect(tenant).toMatchObject({
      id: A.tenantId,
      slug: A.tenantSlug,
      plan: 'esencial',
      settings: { bot_enabled: true, timezone: 'America/Bogota', default_currency: 'COP' },
      publicSettings: { catalog_enabled: true, show_prices: true },
      publicCatalogUrl: `http://localhost:5180/p/${A.tenantSlug}`,
    })
    const b = await B.client.get<Tenant>('/v1/tenant')
    expect(b.body.data.id).toBe(B.tenantId)
  })

  it('datos viejos o inválidos en el JSON no rompen la lectura', async () => {
    await t.admin`update public.tenants set settings = settings || '{"timezone": "Marte/Base", "escalation_timeout_minutes": "x"}'::jsonb
      where id = ${B.tenantId}`
    const res = await B.client.get<Tenant>('/v1/tenant')
    expect(res.status).toBe(200)
    expect(res.body.data.settings).toMatchObject({
      timezone: 'America/Bogota',
      escalation_timeout_minutes: 30,
    })
  })
})

describe('PATCH /v1/tenant', () => {
  it('admin fusiona settings/publicSettings, conserva claves ajenas y audita', async () => {
    await t.admin`update public.tenants set settings = settings || '{"modulo_externo": {"x": 1}}'::jsonb
      where id = ${A.tenantId}`
    const res = await A.client.patch<Tenant>('/v1/tenant', {
      name: 'Inmobiliaria Renombrada',
      settings: {
        bot_enabled: false,
        working_hours: { start: '07:30', end: '17:00', days: [1, 2, 3, 4, 5] },
        notifications: { email_on_appointment: false },
      },
      publicSettings: { headline: 'Tu hogar en Medellín', whatsapp_contact: '+573001112233' },
    })
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      name: 'Inmobiliaria Renombrada',
      settings: {
        bot_enabled: false,
        timezone: 'America/Bogota',
        working_hours: { start: '07:30', end: '17:00', days: [1, 2, 3, 4, 5] },
        notifications: { email_on_escalation: true, email_on_appointment: false },
      },
      publicSettings: { headline: 'Tu hogar en Medellín', catalog_enabled: true },
    })
    const [row] = await t.admin`select settings from public.tenants where id = ${A.tenantId}`
    expect(row?.settings.modulo_externo).toEqual({ x: 1 })
    const [audit] = await t.admin`select diff from public.audit_log
      where tenant_id = ${A.tenantId} and action = 'tenant.updated' order by created_at desc limit 1`
    expect(audit?.diff.name).toBeDefined()
    expect(audit?.diff.settings.bot_enabled).toEqual({ from: true, to: false })
    // Un segundo PATCH parcial no pisa lo anterior.
    const again = await A.client.patch<Tenant>('/v1/tenant', { settings: { country: 'CO' } })
    expect(again.body.data.settings.bot_enabled).toBe(false)
    expect(again.body.data.publicSettings.headline).toBe('Tu hogar en Medellín')
  })

  it('Un parche de un aviso o de una hora no pisa los demás avisos ni el horario', async () => {
    const full = await A.client.patch<Tenant>('/v1/tenant', {
      settings: {
        working_hours: { start: '07:00', end: '16:00', days: [1, 3, 5] },
        notifications: {
          email_on_escalation: false,
          email_on_appointment: false,
          notify_phone: '+573001234567',
        },
      },
    })
    expect(full.status).toBe(200)

    // Solo un aviso: notify_phone y el otro aviso se conservan (antes volvían a null/true).
    const one = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { notifications: { email_on_appointment: true } },
    })
    expect(one.status).toBe(200)
    expect(one.body.data.settings.notifications).toEqual({
      email_on_escalation: false,
      email_on_appointment: true,
      notify_phone: '+573001234567',
      staff_texts: {},
    })

    // Solo la hora de inicio: fin y días se conservan.
    const start = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { working_hours: { start: '06:30' } },
    })
    expect(start.status).toBe(200)
    expect(start.body.data.settings.working_hours).toEqual({
      start: '06:30',
      end: '16:00',
      days: [1, 3, 5],
    })

    // Lo guardado en la base coincide (no solo la respuesta).
    const [row] = await t.admin`select settings from public.tenants where id = ${A.tenantId}`
    expect(row?.settings.notifications.notify_phone).toBe('+573001234567')
    expect(row?.settings.working_hours).toEqual({ start: '06:30', end: '16:00', days: [1, 3, 5] })

    // El horario fusionado se valida completo: un inicio posterior al fin guardado → 400.
    const bad = await A.client.patch('/v1/tenant', {
      settings: { working_hours: { start: '17:00' } },
    })
    expect(bad.status).toBe(400)
    expect(bad.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ['settings', 'working_hours'] })]),
    )
    const badPhone = await A.client.patch('/v1/tenant', {
      settings: { notifications: { notify_phone: '3001234567' } },
    })
    expect(badPhone.status).toBe(400)

    // Quitar el teléfono de avisos explícitamente sí funciona.
    const cleared = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { notifications: { notify_phone: null } },
    })
    expect(cleared.body.data.settings.notifications).toEqual({
      email_on_escalation: false,
      email_on_appointment: true,
      notify_phone: null,
      staff_texts: {},
    })
  })

  it('Textos de los avisos al equipo: se guardan, un parche de otro aviso no los pisa y se validan', async () => {
    const text = 'Cita nueva de {cliente} en {inmueble} el {fecha}\n{enlace_chat}'
    const saved = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { notifications: { staff_texts: { appointment_created: text } } },
    })
    expect(saved.status).toBe(200)
    expect(saved.body.data.settings.notifications.staff_texts).toEqual({
      appointment_created: text,
    })
    // Otro aviso (correo) no pisa los textos guardados.
    const other = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { notifications: { email_on_escalation: true } },
    })
    expect(other.body.data.settings.notifications.staff_texts).toEqual({
      appointment_created: text,
    })
    // Variable que ese aviso no tiene → 400, y no se guarda nada.
    const bad = await A.client.patch('/v1/tenant', {
      settings: {
        notifications: { staff_texts: { appointment_late_cancel: 'Ver {enlace_chat}' } },
      },
    })
    expect(bad.status).toBe(400)
    expect(JSON.stringify(bad.body.error.details)).toContain('{enlace_chat}')
    // Quitar el texto propio: vuelve al de siempre.
    const cleared = await A.client.patch<Tenant>('/v1/tenant', {
      settings: { notifications: { staff_texts: {} } },
    })
    expect(cleared.body.data.settings.notifications.staff_texts).toEqual({})
    // Solo el administrador los edita (el asesor recibe 403; solo lectura no ve la configuración).
    const denied = await agentA.patch('/v1/tenant', {
      settings: { notifications: { staff_texts: { appointment_created: 'x' } } },
    })
    expect(denied.status).toBe(403)
  })

  it('Instrucciones y saludo del asistente → 400 con el aviso del módulo, sin guardar nada', async () => {
    const [before] = await t.admin`select bot_prompt, settings, updated_at from public.tenants
      where id = ${A.tenantId}`
    for (const body of [
      { botPrompt: 'Eres el asistente de la inmobiliaria.' },
      { botPrompt: null },
      { settings: { bot_greeting: 'Hola' } },
      { name: 'Con saludo', settings: { bot_enabled: true, bot_greeting: null } },
    ]) {
      const res = await A.client.patch<never>('/v1/tenant', body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      const issues = (res.body as { error: { details?: { path: string[]; message: string }[] } })
        .error.details
      expect(issues?.map((i) => i.message)).toContain(ASSISTANT_FIELDS_MOVED_MESSAGE)
    }
    const [after] = await t.admin`select bot_prompt, settings, updated_at from public.tenants
      where id = ${A.tenantId}`
    expect(after).toEqual(before)
  })

  it('validación: slug inválido, horario invertido, logo inseguro, vacío', async () => {
    const cases = [
      { slug: '-Mal Slug-' },
      { settings: { working_hours: { start: '18:00', end: '08:00' } } },
      { publicSettings: { whatsapp_contact: '3001112233' } },
      { logoUrl: 'javascript:alert(1)' },
      { logoUrl: '/media/otro-tenant/logo.png' },
      {},
    ]
    for (const body of cases) {
      const res = await A.client.patch('/v1/tenant', body)
      expect(res.status, JSON.stringify(body)).toBe(400)
    }
  })

  it('slug: cambia si está libre; el de otro tenant → 409', async () => {
    const slug = `nuevo-slug-${uniq()}`
    const ok = await A.client.patch<Tenant>('/v1/tenant', { slug })
    expect(ok.body.data).toMatchObject({
      slug,
      publicCatalogUrl: `http://localhost:5180/p/${slug}`,
    })
    const taken = await A.client.patch('/v1/tenant', { slug: B.tenantSlug })
    expect(taken.status).toBe(409)
    expect(taken.body.error.message).toBe('Ese identificador (slug) ya está en uso')
  })

  it('agente no puede escribir (403); para read_only la configuración no existe (404)', async () => {
    expect((await agentA.patch('/v1/tenant', { name: 'Agente' })).status).toBe(403)
    expect((await readerA.patch('/v1/tenant', { name: 'Lector' })).status).toBe(404)
    expect((await agentA.del('/v1/tenant/logo')).status).toBe(403)
    expect((await uploadLogo(agentA, PNG, 'image/png')).status).toBe(403)
    // generar instrucciones es configurar el asistente (`assistant:configure`, solo admin):
    // para el asesor la función no existe (404 genérico, no 403).
    expect(
      (await agentA.post('/v1/tenant/bot-prompt/generate', { text: 'x'.repeat(40) })).status,
    ).toBe(404)
  })
})

describe('logo', () => {
  it('sube (firma real), reemplaza borrando el anterior y elimina', async () => {
    const first = await uploadLogo(A.client, PNG, 'image/png')
    expect(first.status).toBe(201)
    expect(first.body.data.logoUrl).toMatch(
      new RegExp(`^/media/${A.tenantId}/branding/logo-[0-9a-f-]+\\.png$`),
    )
    expect(existsSync(fileOf(first.body.data.logoUrl))).toBe(true)
    const svg = new TextEncoder().encode(
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    )
    const second = await uploadLogo(A.client, svg, 'image/svg+xml', 'logo.svg')
    expect(second.status).toBe(201)
    expect(existsSync(fileOf(first.body.data.logoUrl))).toBe(false)
    const tenant = await agentA.get<Tenant>('/v1/tenant')
    expect(tenant.body.data.logoUrl).toBe(second.body.data.logoUrl)
    const del = await A.client.del<Tenant>('/v1/tenant/logo')
    expect(del.body.data.logoUrl).toBeNull()
    expect(existsSync(fileOf(second.body.data.logoUrl))).toBe(false)
  })

  it('editor: guarda original y encuadre, re-encuadra sin re-subir y limpia archivos', async () => {
    const crop = { x: 10, y: 5, width: 80, height: 80, rotation: 0 }
    const form = new FormData()
    form.set('file', new File([PNG], 'logo.png', { type: 'image/png' }))
    form.set('source', new File([PNG], 'original.png', { type: 'image/png' }))
    form.set('crop', JSON.stringify(crop))
    const first = await A.client.call<TenantLogoResult>('POST', '/v1/tenant/logo', { form })
    expect(first.status).toBe(201)
    const { logoUrl, logoSourceUrl } = first.body.data
    expect(logoSourceUrl).toMatch(
      new RegExp(
        `^/media/${A.tenantId}/branding/logo-original-[0-9a-f-]+\\.png\\?exp=\\d+&sig=[\\w-]{43}$`,
      ),
    )
    expect(first.body.data.logoCrop).toEqual(crop)
    expect(existsSync(fileOf(logoSourceUrl ?? ''))).toBe(true)
    const read = await agentA.get<Tenant>('/v1/tenant')
    expect(tenantSchema.parse(read.body.data).logoCrop).toEqual(crop)

    // Re-encuadre: solo `file` + `crop`; se conserva el mismo original y se borra el resultado viejo.
    const reframe = new FormData()
    reframe.set('file', new File([PNG], 'logo.png', { type: 'image/png' }))
    reframe.set('crop', JSON.stringify({ ...crop, rotation: 90 }))
    const second = await A.client.call<TenantLogoResult>('POST', '/v1/tenant/logo', {
      form: reframe,
    })
    expect(second.status).toBe(201)
    expect(unsigned(second.body.data.logoSourceUrl)).toBe(unsigned(logoSourceUrl))
    expect(second.body.data.logoCrop?.rotation).toBe(90)
    expect(existsSync(fileOf(logoUrl))).toBe(false)
    expect(existsSync(fileOf(logoSourceUrl ?? ''))).toBe(true)

    // `source` sin `crop` y encuadre fuera de rango: 400.
    const noCrop = new FormData()
    noCrop.set('file', new File([PNG], 'logo.png', { type: 'image/png' }))
    noCrop.set('source', new File([PNG], 'o.png', { type: 'image/png' }))
    expect((await A.client.call('POST', '/v1/tenant/logo', { form: noCrop })).status).toBe(400)
    const badCrop = new FormData()
    badCrop.set('file', new File([PNG], 'logo.png', { type: 'image/png' }))
    badCrop.set('crop', '{"x":1,"y":1,"width":-5,"height":1}')
    expect((await A.client.call('POST', '/v1/tenant/logo', { form: badCrop })).status).toBe(400)

    // Quitar el logo borra resultado y original.
    const del = await A.client.del<Tenant>('/v1/tenant/logo')
    expect(del.body.data.logoSourceUrl).toBeNull()
    expect(del.body.data.logoCrop).toBeNull()
    expect(existsSync(fileOf(second.body.data.logoUrl))).toBe(false)
    expect(existsSync(fileOf(logoSourceUrl ?? ''))).toBe(false)
  })

  it('re-encuadrar sin original guardado pide subir la imagen (400)', async () => {
    const form = new FormData()
    form.set('file', new File([PNG], 'logo.png', { type: 'image/png' }))
    form.set('crop', JSON.stringify({ x: 0, y: 0, width: 100, height: 100, rotation: 0 }))
    expect((await B.client.call('POST', '/v1/tenant/logo', { form })).status).toBe(400)
  })

  it('rechaza tipo no permitido, contenido falso, SVG con script, vacío y > 2 MB', async () => {
    expect((await uploadLogo(A.client, PNG, 'image/gif', 'a.gif')).status).toBe(415)
    expect(
      (await uploadLogo(A.client, new TextEncoder().encode('<html></html>'), 'image/png')).status,
    ).toBe(415)
    const evil = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>',
    )
    expect((await uploadLogo(A.client, evil, 'image/svg+xml', 'x.svg')).status).toBe(415)
    expect((await uploadLogo(A.client, new Uint8Array(), 'image/png')).status).toBe(400)
    const big = new Uint8Array(2 * 1024 * 1024 + 10)
    big.set(PNG.subarray(0, 8))
    expect((await uploadLogo(A.client, big, 'image/png')).status).toBe(413)
    expect((await A.client.call('POST', '/v1/tenant/logo', { form: new FormData() })).status).toBe(
      400,
    )
  })
})

describe('logo SVG (SEC-23)', () => {
  it('rechaza un SVG activo que la lista negra anterior dejaba pasar', async () => {
    const svgs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="javascript&#58;alert(1)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><set attributeName="href" to="javas&#x63;ript:alert(1)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=#x"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example/x.css);</style></svg>',
    ]
    for (const svg of svgs) {
      const res = await uploadLogo(
        A.client,
        new TextEncoder().encode(svg),
        'image/svg+xml',
        'x.svg',
      )
      expect(res.status, svg).toBe(415)
    }
  })

  it('guarda el SVG reconstruido, no el archivo subido', async () => {
    const svg =
      '<?xml version="1.0"?><!-- editor --><svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="x" inkscape:v="1" viewBox="0 0 4 4"><metadata>autor</metadata><rect width="4" height="4" fill="#0a5"/></svg>'
    const res = await uploadLogo(A.client, new TextEncoder().encode(svg), 'image/svg+xml', 'l.svg')
    expect(res.status).toBe(201)
    expect(readFileSync(fileOf(res.body.data.logoUrl), 'utf8')).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4" fill="#0a5"/></svg>',
    )
    await A.client.del<Tenant>('/v1/tenant/logo')
  })
})

describe('generar bot_prompt (servicio de IA)', () => {
  const scope = {
    auth: { tenant: { name: 'Andina' } },
    log: pino({ level: 'silent' }),
  } as unknown as Scope
  const deps = {
    env: { AI_SERVICE_URL: 'http://ai:4200/', AI_INTERNAL_TOKEN: 'z'.repeat(20) },
  } as never
  const json = (status: number, body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch

  it('devuelve el prompt generado (no lo guarda) y envía el token interno', async () => {
    let seen: { url: string; token: string | null; body: unknown } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      seen = {
        url,
        token: new Headers(init.headers).get('X-Internal-Token'),
        body: JSON.parse(String(init.body)),
      }
      return new Response(JSON.stringify({ success: true, data: { bot_prompt: ' Hola ' } }))
    }) as unknown as typeof fetch
    const out = await generateBotPrompt(deps, scope, { text: 'x'.repeat(40) }, fake)
    expect(out).toEqual({ botPrompt: 'Hola' })
    expect(seen).toEqual({
      url: 'http://ai:4200/generate-bot-prompt',
      token: 'z'.repeat(20),
      body: { text: 'x'.repeat(40), tenant_name: 'Andina' },
    })
  })

  it('IA sin configurar → 503 INTEGRATION_NOT_CONFIGURED; respuesta mala → 502; caída → 503', async () => {
    await expect(
      generateBotPrompt(
        deps,
        scope,
        { text: 'x'.repeat(40) },
        json(503, { success: false, error: { code: 'AI_NOT_CONFIGURED' } }),
      ),
    ).rejects.toMatchObject({ status: 503, code: 'INTEGRATION_NOT_CONFIGURED' })
    await expect(
      generateBotPrompt(deps, scope, { text: 'x'.repeat(40) }, json(500, { success: false })),
    ).rejects.toMatchObject({ status: 502, code: 'UPSTREAM_ERROR' })
    const down = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(
      generateBotPrompt(deps, scope, { text: 'x'.repeat(40) }, down),
    ).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' })
  })

  it('valida el texto (mínimo 30 caracteres) antes de llamar a la IA', async () => {
    const res = await A.client.post('/v1/tenant/bot-prompt/generate', { text: 'corto' })
    expect(res.status).toBe(400)
  })
})

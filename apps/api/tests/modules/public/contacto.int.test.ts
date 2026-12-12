import { type PortalPropertyPage, publicTenantSchema } from '@inmobiliaria/contracts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildIntApp,
  cleanupTestData,
  type IntApp,
  ORIGIN,
  registerTenant,
  uniq,
} from '../../support/int-app'

/*
 * Contacto público obligatorio: sin un número válido (WhatsApp o teléfono) la inmobiliaria
 * no se publica (catálogo, portal, ficha), el panel lo sabe (`tenant.contactMissing` en la sesión)
 * y no se puede borrar el contacto desde Configuración.
 */

let t: IntApp
let A: Awaited<ReturnType<typeof registerTenant>>
const MARK = `contacto${uniq()}`

type SessionBody = { tenant: { contactMissing?: boolean } }

const setSettings = (value: Record<string, string>) =>
  t.admin`update public.tenants set public_settings = ${t.admin.json(value)} where id = ${A.tenantId}`

const catalog = () => t.app.request(`/public/catalog/${A.tenantSlug}`)
const portal = async () => {
  const res = await t.app.request(`/public/portal/properties?search=${MARK}`)
  return (await res.json()) as { data: PortalPropertyPage }
}
const contactMissing = async () => {
  const session = await A.client.get('/auth/get-session')
  return (session.body as unknown as SessionBody).tenant.contactMissing
}

beforeAll(async () => {
  t = await buildIntApp({ BETTER_AUTH_TRUSTED_ORIGINS: ORIGIN, PUBLIC_APP_URL: 'https://app.test' })
  A = await registerTenant(t.app, `Contacto ${uniq()}`)
  await t.admin`
    insert into public.properties
      (tenant_id, title, property_type, operation_type, is_for_sale, is_for_rent, price,
       city, state, images, status)
    values (${A.tenantId}, ${`${MARK} Apto`}, 'apartment', 'sale', true, false, 300000000,
       'Medellín', 'Antioquia', '{/media/c/1.jpg}', 'active')`
})

afterAll(async () => {
  await cleanupTestData(t.admin)
  await t.close()
})

describe('contacto público obligatorio ', () => {
  it('sin número no se publica: catálogo 404, nada en el portal, y la sesión avisa', async () => {
    await setSettings({ headline: 'Sin contacto' })
    expect((await catalog()).status).toBe(404)
    expect((await portal()).data.items).toHaveLength(0)
    expect(await contactMissing()).toBe(true)
  })

  it('un número que no es E.164 tampoco cuenta (ni el teléfono de un administrador)', async () => {
    await setSettings({ whatsapp_contact: '300 123', contact_phone: 'abc' })
    expect((await catalog()).status).toBe(404)
    expect((await portal()).data.items).toHaveLength(0)
  })

  it('solo con teléfono de llamadas: se publica con canal "phone"', async () => {
    await setSettings({ contact_phone: '+576044445566' })
    const res = await catalog()
    expect(res.status).toBe(200)
    const tenant = publicTenantSchema.parse(((await res.json()) as { data: unknown }).data)
    expect(tenant).toMatchObject({ contactPhone: '+576044445566', contactChannel: 'phone' })
    const items = (await portal()).data.items
    expect(items).toHaveLength(1)
    expect(items[0]?.tenant).toMatchObject({
      contactPhone: '+576044445566',
      contactChannel: 'phone',
    })
    expect(await contactMissing()).toBeUndefined()
  })

  it('con WhatsApp y teléfono: gana el WhatsApp', async () => {
    await setSettings({ whatsapp_contact: '+573001234567', contact_phone: '+576044445566' })
    const body = (await (await catalog()).json()) as { data: unknown }
    expect(publicTenantSchema.parse(body.data)).toMatchObject({
      contactPhone: '+573001234567',
      contactChannel: 'whatsapp',
    })
  })

  it('Configuración no puede dejar la inmobiliaria sin contacto; sí cambiar de uno a otro', async () => {
    await setSettings({ whatsapp_contact: '+573001234567' })
    const clear = await A.client.patch('/v1/tenant', { publicSettings: { whatsapp_contact: null } })
    expect(clear.status).toBe(400)
    expect(JSON.stringify(clear.body.error.details)).toContain('whatsapp_contact')
    const swap = await A.client.patch<{ publicSettings: { contact_phone: string } }>('/v1/tenant', {
      publicSettings: { whatsapp_contact: null, contact_phone: '+573001234567' },
    })
    expect(swap.status).toBe(200)
    expect(swap.body.data.publicSettings.contact_phone).toBe('+573001234567')
    // Un cambio ajeno al contacto no se bloquea.
    const other = await A.client.patch<{
      publicSettings: { city: string; contact_phone: string; headline: string }
    }>('/v1/tenant', { publicSettings: { city: 'Cali' } })
    expect(other.status).toBe(200)
    // Un parche parcial no borra lo demás (antes los `default` de Zod lo rellenaban con null).
    expect(other.body.data.publicSettings).toMatchObject({
      city: 'Cali',
      contact_phone: '+573001234567',
    })
    const bad = await A.client.patch('/v1/tenant', { publicSettings: { contact_phone: '12' } })
    expect(bad.status).toBe(400)
  })

  it('el teléfono de los usuarios ya no es legible por el rol público', async () => {
    const rows = await t.admin<{ ok: boolean }[]>`
      select has_column_privilege('app_public', 'public.users', 'phone', 'SELECT') as ok`
    expect(rows[0]?.ok).toBe(false)
  })
})

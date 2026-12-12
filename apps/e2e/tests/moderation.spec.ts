import type { Browser } from '@playwright/test'
import { E2E_EXTRA } from '../stack/extra-users'
import { WEB_URL } from '../stack/stack'
import { expect, loginAs, test, uniq } from './support/fixtures'
import { loginPlatform } from './support/platform'
import { portal } from './support/portal'

/*
 * Moderación POSTERIOR: una inmobiliaria NUEVA (la crea
 * stack/platform-seed.ts igual que la deja la aprobación de su solicitud) publica una propiedad
 * con un precio absurdo → sale AL INSTANTE en el portal, con un aviso en su ficha (motivo y qué
 * hacer) → el superadministrador la ve en «alertas sin revisar» de /plataforma/moderacion y la
 * oculta con motivo → sale del portal y la inmobiliaria ve el motivo → la vuelve a mostrar →
 * corregir el precio limpia el aviso.
 */

const newAdmin = { email: E2E_EXTRA.newTenant.email, password: E2E_EXTRA.password }

/** ¿Lo ve un visitante NUEVO del portal? (sin la caché de 30 s de otro visitante). */
async function inPortal(browser: Browser, title: string): Promise<boolean> {
  const ctx = await browser.newContext({ baseURL: WEB_URL })
  const res = await ctx.request.get(
    `/api/public/portal/properties?search=${encodeURIComponent(title)}&pageSize=12`,
  )
  expect(res.status()).toBe(200)
  const body = (await res.json()) as { data: { items: { title: string }[] } }
  await ctx.close()
  return body.data.items.some((p) => p.title === title)
}

test('inmobiliaria nueva: publica al instante; el precio absurdo solo avisa y la plataforma puede ocultarla', async ({
  page,
  browser,
}) => {
  const title = uniq('Casa campestre con aviso')

  // 1. La inmobiliaria nueva publica una propiedad (activa) con un precio absurdo.
  await loginAs(page, newAdmin)
  const created = await page.request.post('/api/v1/properties', {
    headers: { Origin: WEB_URL },
    data: {
      title,
      description: 'Casa campestre con jardín, chimenea y vista a las montañas (prueba E2E).',
      propertyType: 'house',
      operationType: 'sale',
      price: 450,
      city: 'Rionegro',
      state: 'Antioquia',
      bedrooms: 4,
      bathrooms: 3,
      builtArea: 210,
      totalArea: 900,
      images: ['/media/seed/casa-exterior-01.webp'],
      status: 'active',
    },
  })
  expect(created.status(), await created.text()).toBe(201)
  const id = ((await created.json()) as { data: { id: string } }).data.id

  // 2. Ya sale en el portal; en su ficha ve el aviso con el motivo y qué hacer.
  await expect.poll(() => inPortal(browser, title)).toBe(true)
  await page.goto(`/properties/${id}`)
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  const notice = page.getByRole('status', { name: 'Avisos del filtro automático' })
  await expect(notice).toContainText('El precio de venta parece muy bajo (450)')
  await expect(notice).toContainText('ya está publicada')

  // 3. El superadministrador la ve en «alertas sin revisar» y la oculta con motivo.
  const platform = await browser.newContext({ baseURL: WEB_URL })
  const admin = await platform.newPage()
  await loginPlatform(admin)
  await admin.goto('/plataforma/moderacion')
  await expect(
    admin.getByRole('heading', { level: 1, name: 'Moderación de contenido' }),
  ).toBeVisible()
  const list = admin.getByRole('list', { name: 'Propiedades con alertas' })
  // La fila y su menú «Acciones de …» nombran la propiedad: solo la fila.
  const row = list.getByRole('button', { name: new RegExp(`^(?!Acciones de ).*${title}`) })
  await expect(row).toBeVisible()
  await expect(row).toContainText(E2E_EXTRA.newTenant.name)
  await row.click()
  const sheet = admin.getByRole('dialog', { name: title })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Ocultar del portal' }).click()
  const confirm = admin.getByRole('dialog', { name: 'Ocultar la propiedad' })
  await confirm.getByRole('textbox').fill('El precio no corresponde al inmueble (prueba E2E)')
  await confirm.getByRole('button', { name: 'Ocultar' }).click()
  await expect(admin.getByText(/Oculta: la inmobiliaria verá el motivo/)).toBeVisible()
  await expect(list.getByRole('button', { name: new RegExp(title) })).toHaveCount(0)

  // 4. Sale del portal y la inmobiliaria ve el motivo.
  await expect.poll(() => inPortal(browser, title)).toBe(false)
  await page.reload()
  const hidden = page.getByRole('status', { name: 'Propiedad oculta por la plataforma' })
  await expect(hidden).toContainText('El precio no corresponde al inmueble (prueba E2E)')

  // 5. La vuelve a mostrar (vista «Ocultas») y regresa al portal.
  await admin.goto('/plataforma/moderacion?view=hidden')
  await admin.getByRole('button', { name: new RegExp(`^(?!Acciones de ).*${title}`) }).click()
  await admin
    .getByRole('dialog', { name: title })
    .getByRole('button', { name: 'Volver a mostrar' })
    .click()
  await expect(admin.getByText(/Visible de nuevo/)).toBeVisible()
  await platform.close()
  await expect.poll(() => inPortal(browser, title)).toBe(true)
  const visitor = await browser.newPage()
  await portal.search(visitor, title)
  await expect(portal.result(visitor, title)).toBeVisible()
  await visitor.close()

  // 6. Corregir el precio limpia el aviso solo.
  const fixed = await page.request.patch(`/api/v1/properties/${id}`, {
    headers: { Origin: WEB_URL },
    data: { price: 780_000_000 },
  })
  expect(fixed.status(), await fixed.text()).toBe(200)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
  await expect(page.getByRole('status', { name: 'Avisos del filtro automático' })).toHaveCount(0)
  await expect(
    page.getByRole('status', { name: 'Propiedad oculta por la plataforma' }),
  ).toHaveCount(0)
})

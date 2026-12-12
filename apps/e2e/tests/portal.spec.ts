import { expect, test } from './support/fixtures'
import { portal } from './support/portal'

/*
 * Portal público (página inicial, sin registro): búsqueda, filtros y ficha con el contacto de la
 * inmobiliaria CORRECTA (la que publica el inmueble; por WhatsApp, sin formularios).
 * El portal está en rediseño: los selectores viven en ./support/portal.ts.
 */

/** Inmuebles del seed que nunca deben verse (inactivos, vendidos, arrendados). */
const HIDDEN = [
  'Casa en Sabaneta (inactiva)',
  'Apartamento en Belén (vendido)',
  'Apartamento en El Poblado (arrendado)',
  'Oficina en El Prado (inactiva)',
  'Casa en Alto Prado (vendida)',
  'Apartamento en Villa Carolina (arrendado)',
]

test.describe('portal público', () => {
  test('búsqueda libre: solo lo que coincide y nunca lo no disponible', async ({ page }) => {
    await portal.search(page, 'Riomar')
    await expect(portal.result(page, 'Penthouse en Riomar')).toBeVisible()
    await expect(portal.result(page, 'Apartamento en Riomar')).toBeVisible()
    await expect(portal.result(page, 'Penthouse dúplex en El Poblado')).toHaveCount(0)

    await portal.search(page, 'Prado')
    await expect(portal.result(page, 'Apartamento amoblado en El Prado')).toBeVisible()
    for (const title of HIDDEN) await expect(portal.result(page, title)).toHaveCount(0)
  })

  test('filtros: tipo de inmueble y operación', async ({ page }) => {
    await page.goto('/')
    // El inicio rediseñado pagina "Todos los inmuebles": se filtra sin suponer qué sale primero.
    await page.waitForLoadState('networkidle')
    await portal.filter(page, 'Tipo de inmueble', 'Casa')
    await expect(portal.result(page, 'Casa en Villa Country')).toBeVisible()
    await expect(portal.result(page, 'Penthouse en Riomar')).toHaveCount(0)
    await expect(portal.result(page, 'Oficina en Ciudad del Río')).toHaveCount(0)

    await portal.filter(page, 'Tipo de inmueble', 'Todos')
    await portal.filter(page, 'Tipo de operación', 'Arrendar')
    await expect(portal.result(page, 'Oficina en Ciudad del Río')).toBeVisible()
    // Solo venta → no aparece con "Arrendar".
    await expect(portal.result(page, 'Penthouse en Riomar')).toHaveCount(0)
  })

  test('ficha: el WhatsApp es el de la inmobiliaria que publica, con el inmueble', async ({
    page,
  }) => {
    await portal.search(page, 'Villa Country')
    await portal.result(page, 'Casa en Villa Country').click()
    await page.waitForURL(/\/p\/caribe-hogar\/propiedades\/[0-9a-f-]{36}/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Casa en Villa Country' }),
    ).toBeVisible()
    await expect(portal.contactAside(page)).toContainText('Caribe Hogar')
    const href = (await portal.whatsappVisit(page).getAttribute('href')) ?? ''
    expect(href).toMatch(/^https:\/\/wa\.me\/57\d{10}\?text=/)
    expect(decodeURIComponent(href)).toContain('Casa en Villa Country')
  })
})

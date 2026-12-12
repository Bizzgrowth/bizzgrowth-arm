import { expect, test } from './support/fixtures'
import { portal } from './support/portal'
import { saved } from './support/saved'

/*
 * Descubrimiento en el portal: "Inmuebles similares" al final de la ficha y "Vistos
 * recientemente" en la portada. Cada prueba con su navegador (historial vacío).
 */

test.describe('inmuebles similares', () => {
  test('al bajar en la ficha: solo de la MISMA inmobiliaria, sin la propia, y «Ver todos» filtra el catálogo', async ({
    page,
  }) => {
    const path = await saved.openFicha(page, 'Riomar', 'Apartamento en Riomar')
    const [, , slug, , id] = path.split('/')
    expect(slug).toBe('caribe-hogar')

    // Se carga al acercarse al final de la ficha (como el mapa).
    const section = page.getByRole('region', { name: 'Inmuebles similares' })
    for (let i = 0; i < 30 && !(await section.count()); i++) {
      await page.mouse.wheel(0, 600)
      await page.waitForTimeout(150)
    }
    await expect(section).toBeVisible()
    const list = section.getByRole('list', { name: 'Inmuebles similares' })
    const hrefs = await list
      .getByRole('heading', { level: 3 })
      .getByRole('link')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''))
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) {
      expect(href, 'misma inmobiliaria').toMatch(/^\/p\/caribe-hogar\/propiedades\/[0-9a-f-]{36}$/)
      expect(href, 'sin la propia').not.toContain(id ?? '-')
    }

    await section.getByRole('link', { name: /^Ver todos/ }).click()
    await page.waitForURL((u) => u.pathname === '/p/caribe-hogar')
    const params = new URL(page.url()).searchParams
    expect(params.get('operationType')).toBe('sale')
    expect(params.get('propertyType')).toBe('apartment')
    expect(params.get('city')).toBe('Barranquilla')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  })
})

test.describe('vistos recientemente', () => {
  test('dos fichas abiertas → la portada las muestra (la más reciente primero); borrar y deshacer', async ({
    page,
  }) => {
    // Sin historial no hay sección.
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    await expect(saved.viewedRegion(page)).toHaveCount(0)

    await saved.openFicha(page, 'Villa Country', 'Casa en Villa Country')
    await saved.openFicha(page, 'Riomar', 'Penthouse en Riomar')

    await saved.scrollToViewed(page)
    const region = saved.viewedRegion(page)
    const titles = await region
      .getByRole('list', { name: 'Vistos recientemente' })
      .getByRole('heading', { level: 3 })
      .allTextContents()
    expect(titles).toEqual([
      expect.stringContaining('Penthouse en Riomar'),
      expect.stringContaining('Casa en Villa Country'),
    ])
    // La tarjeta del portal, con su corazón.
    await expect(saved.heart(region, 'Penthouse en Riomar')).toBeVisible()

    await region.getByRole('button', { name: 'Borrar historial' }).click()
    await expect(region).toHaveCount(0)
    await expect(saved.toast(page)).toContainText('Historial borrado')
    await saved.toast(page).getByRole('button', { name: 'Deshacer' }).click()
    await expect(saved.viewedRegion(page)).toBeVisible()
    await expect(
      saved
        .viewedRegion(page)
        .getByRole('list', { name: 'Vistos recientemente' })
        .getByRole('heading', { level: 3 }),
    ).toHaveCount(2)
  })

  test('el buscador del portal no cuenta como visita', async ({ page }) => {
    await portal.search(page, 'Riomar')
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 400)
    await page.waitForTimeout(800)
    await expect(saved.viewedRegion(page)).toHaveCount(0)
  })
})

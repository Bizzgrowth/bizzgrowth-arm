import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { portal } from './support/portal'

/*
 * Flujos nuevos del portal público:
 *  - el buscador acepta texto ANTES de que React hidrate (HTML pre-renderizado) y no lo pierde;
 *  - la ficha no tiene formularios de contacto: el cliente agenda por WhatsApp (o llama).
 * Selectores del portal en ./support/portal.ts (zona en rediseño).
 */

/** Retrasa los scripts de la app: así lo que se escribe ocurre seguro antes de hidratar. */
async function slowScripts(page: Page, ms: number) {
  await page.route(/\/assets\/.+\.js(\?.*)?$/, async (route) => {
    await new Promise((r) => setTimeout(r, ms))
    await route.continue()
  })
}

test.describe('portal: buscador antes de hidratar', () => {
  test('lo escrito apenas carga la página se conserva al hidratar', async ({ page }) => {
    await slowScripts(page, 2_500)
    await page.goto('/', { waitUntil: 'commit' })
    const box = portal.searchBox(page)
    await box.waitFor()
    // Teclea como una persona apurada, sin esperar a que cargue el JavaScript.
    await box.pressSequentially('Riomar', { delay: 40 })
    await page.waitForLoadState('networkidle')
    await expect(box).toHaveValue('Riomar')
    await portal.searchButton(page).click()
    await expect(portal.result(page, 'Penthouse en Riomar')).toBeVisible()
    await expect(portal.result(page, 'Penthouse dúplex en El Poblado')).toHaveCount(0)
  })

  test('buscar (Enter) antes de hidratar también lleva a los resultados', async ({ page }) => {
    await slowScripts(page, 2_500)
    await page.goto('/', { waitUntil: 'commit' })
    const box = portal.searchBox(page)
    await box.waitFor()
    await box.pressSequentially('Villa Country', { delay: 30 })
    await box.press('Enter')
    await page.waitForLoadState('networkidle')
    await expect(portal.searchBox(page)).toHaveValue('Villa Country')
    await expect(portal.result(page, 'Casa en Villa Country')).toBeVisible()
    await expect(portal.result(page, 'Penthouse en Riomar')).toHaveCount(0)
  })
})

test.describe('portal: contacto de la ficha', () => {
  test('sin formularios: «Agendar visita por WhatsApp» con el inmueble en el mensaje', async ({
    page,
  }) => {
    await portal.search(page, 'Riomar')
    await portal.result(page, 'Apartamento en Riomar').click()
    await page.waitForURL(/\/p\/caribe-hogar\/propiedades\/[0-9a-f-]{36}/)
    await expect(
      page.getByRole('heading', { level: 1, name: 'Apartamento en Riomar' }),
    ).toBeVisible()
    const wa = portal.whatsappVisit(page)
    await expect(wa).toBeVisible()
    const href = (await wa.getAttribute('href')) ?? ''
    expect(href).toMatch(/^https:\/\/wa\.me\/57\d{10}\?text=/)
    expect(decodeURIComponent(href)).toContain('Apartamento en Riomar')
    const aside = portal.contactAside(page)
    await expect(aside.getByRole('textbox')).toHaveCount(0)
    await expect(aside.getByRole('checkbox')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Me interesa|Solicitar visita/ })).toHaveCount(0)
  })
})

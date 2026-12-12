import { ROBOTS_NOINDEX } from '../../../packages/contracts/src/seo'
import { WEB_URL } from '../stack/stack'
import { expect, loginApi, test } from './support/fixtures'
import { portal } from './support/portal'
import { saved } from './support/saved'

/*
 * "Guardados" sin registro y "Compartir" en la ficha. Cada prueba tiene su propio
 * navegador (localStorage vacío). "Bodega en la Vía 40" (Caribe) no la usa ningún otro spec: la
 * de "ya no está disponible" la inactiva y la deja activa al terminar.
 */

const BODEGA = 'Bodega en la Vía 40'
const CASA = 'Casa en Alto Prado'

test.describe('guardados', () => {
  test('guardar desde una tarjeta no navega, cuenta en la cabecera y sale en /guardados; quitar con deshacer', async ({
    page,
  }) => {
    await portal.search(page, 'Vía 40')
    const url = page.url()
    const heart = saved.heart(page, BODEGA)
    await expect(heart).toHaveAttribute('aria-pressed', 'false')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await expect(saved.heart(page, BODEGA)).toHaveAccessibleName(/^Quitar de guardados: /)
    expect(page.url(), 'el corazón no abre la ficha').toBe(url)
    await expect(saved.toast(page)).toContainText('Guardado')

    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(saved.headerLink(page)).toHaveAccessibleName('Guardados (1)')
    await saved.headerLink(page).click()
    await page.waitForURL('**/guardados')

    await expect(page.getByRole('heading', { level: 1, name: 'Tus guardados' })).toBeVisible()
    await expect(page.getByText('1 inmueble guardado')).toBeVisible()
    const list = saved.list(page)
    await expect(list.getByRole('link', { name: new RegExp(BODEGA) })).toBeVisible()

    await saved.remove(list, BODEGA).click()
    await expect(page.getByRole('heading', { name: 'Aún no tienes guardados' })).toBeVisible()
    await expect(saved.toast(page)).toContainText('Quitado de guardados')
    await saved.toast(page).getByRole('button', { name: 'Deshacer' }).click()
    await expect(saved.list(page).getByRole('link', { name: new RegExp(BODEGA) })).toBeVisible()
    await expect(saved.headerLink(page)).toHaveAccessibleName('Guardados (1)')
  })

  test('guardar desde la ficha', async ({ page }) => {
    await saved.openFicha(page, 'Alto Prado', CASA)
    const button = saved.fichaSave(page)
    await expect(button).toHaveAccessibleName('Guardar')
    await button.click()
    await expect(button).toHaveAccessibleName('Quitar de guardados')
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(saved.headerLink(page)).toHaveAccessibleName('Guardados (1)')

    await page.goto('/guardados')
    await expect(saved.list(page).getByRole('link', { name: new RegExp(CASA) })).toBeVisible()
  })

  test('un guardado que deja de publicarse aparece como «Ya no está disponible»', async ({
    page,
  }) => {
    await portal.search(page, 'Vía 40')
    const path = await saved.fichaPathOf(page, BODEGA)
    const id = path.split('/').at(-1) ?? ''
    await saved.heart(page, BODEGA).click()
    await expect(saved.heart(page, BODEGA)).toHaveAttribute('aria-pressed', 'true')

    await loginApi(page, 'caribe', 'admin')
    const setStatus = (status: 'inactive' | 'active') =>
      page.request.patch(`/api/v1/properties/${id}`, {
        data: { status },
        headers: { Origin: WEB_URL },
      })
    expect((await setStatus('inactive')).status()).toBe(200)
    try {
      await page.goto('/guardados')
      const gone = saved.gone(page)
      await expect(gone).toBeVisible()
      await expect(gone.getByText('Ya no está disponible')).toBeVisible()
      // Sin enlace (la ficha ya no existe) y con "Quitar".
      await expect(gone.getByRole('link')).toHaveCount(0)
      await expect(saved.list(page)).toHaveCount(0)
      await saved.remove(gone, BODEGA).click()
      await expect(page.getByRole('heading', { name: 'Aún no tienes guardados' })).toBeVisible()
    } finally {
      expect((await setStatus('active')).status()).toBe(200)
    }
  })

  test('/guardados es pública pero no indexable', async ({ page }) => {
    const res = await page.request.get('/guardados')
    expect(res.status()).toBe(200)
    expect(res.headers()['x-robots-tag']).toBe(ROBOTS_NOINDEX)
    await page.goto('/guardados')
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', ROBOTS_NOINDEX)
    await expect(page.getByRole('heading', { name: 'Aún no tienes guardados' })).toBeVisible()
  })
})

test.describe('compartir la ficha', () => {
  test('escritorio: menú con WhatsApp (wa.me con la URL de la ficha) y «Copiar enlace»', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB_URL })
    const path = await saved.openFicha(page, 'Alto Prado', CASA)
    const url = saved.absolute(path)

    const trigger = page.getByRole('main').getByRole('button', { name: 'Compartir' })
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    // El menú (la ficha tiene además su propio botón de WhatsApp para escribir a la inmobiliaria).
    const menu = page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`)
    const wa = menu.getByRole('link', { name: 'WhatsApp', exact: true })
    const href = new URL((await wa.getAttribute('href')) ?? '')
    expect(href.origin).toBe('https://wa.me')
    expect(href.searchParams.get('text')).toBe(`Mira este inmueble: ${CASA} ${url}`)

    await menu.getByRole('button', { name: 'Copiar enlace' }).click()
    await expect(saved.toast(page)).toContainText('Enlace copiado')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })
})

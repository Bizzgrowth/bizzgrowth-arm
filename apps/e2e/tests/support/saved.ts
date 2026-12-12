import { expect, type Locator, type Page } from '@playwright/test'
import { WEB_URL } from '../../stack/stack'
import { portal } from './portal'

/*
 * SELECTORES de lo nuevo del portal (Guardados y Compartir, Similares, Vistos
 * recientemente), en un solo lugar como los de ./portal.ts. Todos por rol y nombre accesible.
 */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const saved = {
  /** Abre la ficha de un inmueble buscándolo en el portal; devuelve su ruta `/p/<slug>/propiedades/<id>`. */
  async openFicha(page: Page, search: string, title: string): Promise<string> {
    await portal.search(page, search)
    await portal.result(page, title).click()
    await page.waitForURL(/\/p\/[a-z0-9-]+\/propiedades\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    return new URL(page.url()).pathname
  },

  /** Ruta de la ficha de un resultado del portal (sin abrirla). */
  async fichaPathOf(page: Page, title: string): Promise<string> {
    const href = await portal.result(page, title).getAttribute('href')
    if (!href) throw new Error(`sin enlace para ${title}`)
    return href
  },

  /** Corazón de una tarjeta del portal (su nombre lleva el título del inmueble). */
  heart(scope: Page | Locator, title: string): Locator {
    return scope.getByRole('button', {
      name: new RegExp(`^(Guardar|Quitar de guardados): ${esc(title)}`),
    })
  },

  /** "Guardar" con texto de la ficha (cambia a "Quitar de guardados"). */
  fichaSave(page: Page): Locator {
    return page.getByRole('main').getByRole('button', { name: /^(Guardar|Quitar de guardados)$/ })
  },

  /**
   * Acceso a `/guardados` de la cabecera ("Guardados (N)" con N guardados). En la portada la
   * cabecera va dentro del hero (en `main`, sin rol `banner`): se busca en toda la página.
   */
  headerLink(page: Page): Locator {
    return page.getByRole('link', { name: /^Guardados/ })
  },

  /** Aviso breve de las páginas públicas (`role="status"`). */
  toast(page: Page): Locator {
    return page.locator('[data-public-toast]')
  },

  /** Lista de disponibles en `/guardados`. */
  list(page: Page): Locator {
    return page.getByRole('list', { name: 'Inmuebles guardados' })
  },

  /** Sección de los que ya no están publicados en `/guardados`. */
  gone(page: Page): Locator {
    return page.getByRole('region', { name: 'Ya no están disponibles' })
  },

  /** Botón "Quitar" visible de un guardado. */
  remove(scope: Page | Locator, title: string): Locator {
    return scope.getByRole('button', { name: new RegExp(`^Quitar\\s*: ${esc(title)}`) })
  },

  /** "Vistos recientemente" en la portada (isla que se hidrata al acercarse). */
  viewedRegion(page: Page): Locator {
    return page.getByRole('region', { name: 'Vistos recientemente' })
  },

  /** Baja por la portada como una persona hasta que aparece "Vistos recientemente". */
  async scrollToViewed(page: Page) {
    await page.goto('/')
    await page.waitForLoadState('networkidle')
    const region = saved.viewedRegion(page)
    for (let y = 0; y < 4000 && !(await region.count()); y += 400) {
      await page.mouse.wheel(0, 400)
      await page.waitForTimeout(150)
    }
    await expect(region).toBeVisible()
    await region.scrollIntoViewIfNeeded()
  },

  /** URL absoluta de una ruta del sitio (lo que se comparte). */
  absolute(path: string): string {
    return `${WEB_URL}${path}`
  },
}

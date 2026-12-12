import { expect, type Locator, type Page } from '@playwright/test'

/*
 * SELECTORES DEL PORTAL PÚBLICO (`/` y `/p/:slug/propiedades/:id`), en un solo lugar porque el
 * portal está en rediseño (otro agente): si cambian textos o estructura, se ajusta SOLO este
 * archivo. Todos son por rol y nombre accesible.
 */
export const portal = {
  /** Abre el portal y busca un texto libre (ciudad, zona o palabra clave). */
  async search(page: Page, text: string) {
    await page.goto('/')
    // `/` es HTML pre-renderizado: se espera a que React hidrate antes de escribir (si no, el
    // texto se pierde al hidratar).
    await page.waitForLoadState('networkidle')
    const box = page.getByRole('search', { name: 'Buscar inmuebles' }).getByRole('searchbox')
    await box.fill(text)
    await page
      .getByRole('search', { name: 'Buscar inmuebles' })
      .getByRole('button', { name: 'Buscar' })
      .click()
    await expect(box).toHaveValue(text)
    await page.waitForLoadState('networkidle')
  },

  /** Caja del buscador principal (existe ya en el HTML pre-renderizado, antes de hidratar). */
  searchBox(page: Page): Locator {
    return page.getByRole('search', { name: 'Buscar inmuebles' }).getByRole('searchbox')
  },

  /** Botón "Buscar" del buscador principal. */
  searchButton(page: Page): Locator {
    return page.getByRole('search', { name: 'Buscar inmuebles' }).getByRole('button', {
      name: 'Buscar',
    })
  },

  /** Región de resultados (su encabezado dice "N inmuebles…"). */
  results(page: Page): Locator {
    return page.getByRole('region', { name: /inmuebles?/ }).first()
  },

  /** Tarjeta/enlace de un inmueble en los resultados por su título. */
  result(page: Page, title: string): Locator {
    return page.getByRole('heading', { level: 3, name: title }).getByRole('link', { name: title })
  },

  /**
   * Aplica un filtro como lo haría una persona (portal rediseñado):
   *  - "Tipo de operación" (Todo / Comprar / Arrendar) vive en el buscador del inicio;
   *  - "Tipo de inmueble", en la columna de filtros del listado (escritorio, 1440 px).
   */
  async filter(page: Page, group: 'Tipo de inmueble' | 'Tipo de operación', option: string) {
    if (group === 'Tipo de operación') {
      const search = page.getByRole('search', { name: 'Buscar inmuebles' })
      const ops = search.getByRole('group', { name: '¿Qué buscas?' })
      const label = option === 'Todos' ? 'Todo' : option
      // Radio visualmente oculto: se pulsa su etiqueta, como una persona.
      await ops.getByText(label, { exact: true }).click()
      await expect(ops.getByRole('radio', { name: label, exact: true })).toBeChecked()
      await search.getByRole('button', { name: 'Buscar' }).click()
      return
    }
    // Escritorio: botones de "Tipo de inmueble" en la columna de filtros fija del
    // listado ("Todos" = todos). Esa isla se hidrata al acercarse a la pantalla: antes, el clic
    // no hace nada.
    const types = page
      .getByRole('complementary', { name: /Filtros/ })
      .getByRole('group', { name: group })
    await types.scrollIntoViewIfNeeded()
    await expect(page.locator('[data-island="portal-results"]')).toHaveAttribute(
      'data-hydrated',
      'true',
    )
    await types.getByRole('button', { name: option, exact: true }).click()
  },

  /**
   * contacto de la ficha (sin formularios): «Agendar visita por WhatsApp» (en escritorio la
   * tarjeta de la derecha; el primero visible) con el inmueble en el mensaje.
   */
  whatsappVisit(page: Page): Locator {
    return page.getByRole('link', { name: 'Agendar visita por WhatsApp' }).first()
  },

  /** Contenedor de contacto de la ficha (escritorio). */
  contactAside(page: Page): Locator {
    return page.getByRole('complementary', { name: 'Contacto' })
  },
}

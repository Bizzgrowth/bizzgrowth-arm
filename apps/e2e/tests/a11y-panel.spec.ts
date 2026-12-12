import type { Page } from '@playwright/test'
import { expectNoBlocking, scan, settle, type Theme, useTheme } from './support/a11y'
import { apiGet, expect, loginApi, test } from './support/fixtures'
import { loginPlatform } from './support/platform'

/*
 * Accesibilidad del PANEL: axe-core sobre las vistas principales a 1440 y 390 px, en claro
 * y en oscuro. Falla si reaparece cualquier violación SERIA o CRÍTICA (contraste, etiquetas,
 * nombres accesibles, foco, target-size, ARIA). Detalle en docs/arquitectura/QA.md.
 */

type Paged = { items: { id: string }[] }

// cada sección en su módulo (Configuración solo con lo de la inmobiliaria).
const SECTIONS: [string, string][] = [
  ...['general', 'team', 'notifications', 'inbox', 'privacy', 'billing'].map(
    (t): [string, string] => [`configuración: ${t}`, `/settings?tab=${t}`],
  ),
  ...['channels', 'integrations', 'api'].map((t): [string, string] => [
    `conectores: ${t}`,
    `/conectores?tab=${t}`,
  ]),
  ['empleado ia: conocimiento', '/empleado-ia?tab=knowledge'],
  ['empleado ia: automatizaciones', '/empleado-ia?tab=automations'],
  ['citas: agenda de visitas', '/appointments/agenda'],
  ...['profile', 'security', 'preferences'].map((t): [string, string] => [
    `mi cuenta: ${t}`,
    `/mi-cuenta?tab=${t}`,
  ]),
]

interface View {
  name: string
  /** Ruta (puede depender de ids del seed). */
  path: (ids: Ids) => string
  /** Acción tras cargar (abrir un diálogo…); devuelve el selector a evaluar (o nada = página). */
  act?: (page: Page) => Promise<string | undefined>
  platform?: boolean
}

interface Ids {
  property: string
  lead: string
  escalation: string
}

const VIEWS: View[] = [
  { name: 'dashboard', path: () => '/dashboard' },
  { name: 'propiedades', path: () => '/properties' },
  { name: 'propiedad nueva', path: () => '/properties/new' },
  { name: 'propiedad detalle', path: (i) => `/properties/${i.property}` },
  { name: 'leads', path: () => '/leads' },
  { name: 'lead detalle', path: (i) => `/leads/${i.lead}` },
  {
    name: 'lead: unir con otro',
    path: (i) => `/leads/${i.lead}`,
    act: async (page) => {
      await page.getByRole('button', { name: 'Unir con otro' }).click()
      const dialog = page.getByRole('dialog', { name: 'Unir con otro cliente' })
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('[data-slot="skeleton"]')).toHaveCount(0)
      return '[role="dialog"]'
    },
  },
  {
    name: 'lead: unir (vista previa)',
    path: (i) => `/leads/${i.lead}`,
    act: async (page) => {
      await page.getByRole('button', { name: 'Unir con otro' }).click()
      const dialog = page.getByRole('dialog', { name: 'Unir con otro cliente' })
      await dialog.getByLabel('¿Con qué cliente lo unes?').fill('')
      await dialog.getByRole('list', { name: 'Clientes' }).getByRole('button').first().click()
      await expect(dialog.getByText('Se conserva', { exact: true })).toBeVisible()
      return '[role="dialog"]'
    },
  },
  { name: 'escalaciones', path: () => '/escalations' },
  { name: 'escalación detalle', path: (i) => `/escalations/${i.escalation}` },
  { name: 'citas', path: () => '/appointments' },
  { name: 'propietarios', path: () => '/owners' },
  { name: 'monitor', path: () => '/monitor' },
  ...SECTIONS.map(([name, path]) => ({ name, path: () => path })),
  { name: 'plataforma', path: () => '/plataforma', platform: true },
  { name: 'plataforma: moderación', path: () => '/plataforma/moderacion', platform: true },
]

const COMBOS: { width: number; height: number; theme: Theme }[] = [
  { width: 1440, height: 900, theme: 'light' },
  { width: 1440, height: 900, theme: 'dark' },
  { width: 390, height: 844, theme: 'light' },
  { width: 390, height: 844, theme: 'dark' },
]

// Sin traza: con ella axe tarda varias veces más (la captura de pantalla del fallo sí queda).
test.use({ trace: 'off' })

let ids: Ids | null = null

async function seedIds(page: Page): Promise<Ids> {
  if (ids) return ids
  const [p, l, e] = await Promise.all([
    apiGet<Paged>(page, '/v1/properties?pageSize=1'),
    apiGet<Paged>(page, '/v1/leads?pageSize=1'),
    apiGet<Paged>(page, '/v1/escalations?pageSize=1'),
  ])
  const pick = (x: Paged, what: string) => {
    const id = x.items[0]?.id
    if (!id) throw new Error(`el seed no tiene ${what}`)
    return id
  }
  ids = {
    property: pick(p, 'propiedades'),
    lead: pick(l, 'leads'),
    escalation: pick(e, 'escalaciones'),
  }
  return ids
}

for (const combo of COMBOS) {
  const tag = `${combo.width}px ${combo.theme === 'dark' ? 'oscuro' : 'claro'}`
  test.describe(`accesibilidad del panel · ${tag}`, () => {
    test.use({ viewport: { width: combo.width, height: combo.height } })

    for (const view of VIEWS) {
      test(view.name, async ({ page }) => {
        await useTheme(page, combo.theme)
        if (view.platform) await loginPlatform(page)
        else await loginApi(page, 'andina', 'admin')
        const path = view.path(
          view.platform ? { property: '', lead: '', escalation: '' } : await seedIds(page),
        )
        await page.goto(path)
        await settle(page)
        await expect(page.locator('html')).toHaveClass(
          combo.theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
        )
        const include = view.act ? await view.act(page) : undefined
        if (view.act) await page.waitForTimeout(300)
        const label = `${view.name} (${tag})`
        expectNoBlocking(await scan(page, label, include), label)
      })
    }
  })
}

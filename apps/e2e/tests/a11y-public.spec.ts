import type { Page } from '@playwright/test'
import { expectNoBlocking, scan, settle, type Theme, useTheme } from './support/a11y'
import { expect, test } from './support/fixtures'
import { portal } from './support/portal'

/*
 * Accesibilidad de lo PÚBLICO: portal, ficha, páginas legales,
 * login, "Publica con nosotros" y `/guardados` vacía y con datos, a 1440 y 390 px en claro
 * y oscuro. Falla con violaciones
 * SERIAS o CRÍTICAS de axe (mismas reglas que a11y-panel.spec.ts) y si la página tiene scroll
 * horizontal.
 */

const PAGES: { name: string; path: string | 'ficha' | 'guardados-datos' }[] = [
  { name: 'portal', path: '/' },
  { name: 'ficha', path: 'ficha' },
  { name: 'política de datos', path: '/privacy' },
  { name: 'aviso de privacidad', path: '/aviso-de-privacidad' },
  { name: 'términos', path: '/terms' },
  { name: 'transmisión de datos', path: '/transmision-de-datos' },
  { name: 'login', path: '/login' },
  { name: 'publica con nosotros', path: '/publica-con-nosotros' },
  { name: 'guardados vacía', path: '/guardados' },
  { name: 'guardados con datos', path: 'guardados-datos' },
]

/**
 * Siembra en el navegador dos guardados reales (Riomar) y uno que ya no existe: la página pinta
 * disponibles y "Ya no está disponible".
 */
async function seedSaved(page: Page) {
  const res = await page.request.get('/api/public/portal/properties?search=Riomar&pageSize=2')
  const { data } = (await res.json()) as {
    data: { items: { id: string; title: string; city: string; tenant: { slug: string } }[] }
  }
  const entries = [
    ...data.items.map((p, i) => ({
      id: p.id,
      slug: p.tenant.slug,
      savedAt: new Date(Date.now() - i * 60_000).toISOString(),
      snap: { title: p.title, propertyType: 'apartment', zone: null, city: p.city, cover: null },
    })),
    {
      id: '0b1c2d3e-4f50-4617-8899-aabbccddeeff',
      slug: 'caribe-hogar',
      savedAt: new Date(Date.now() - 3_600_000).toISOString(),
      snap: {
        title: 'Retirado',
        propertyType: 'house',
        zone: 'Riomar',
        city: 'Barranquilla',
        cover: null,
      },
    },
  ]
  await page.addInitScript((json) => {
    try {
      localStorage.setItem('arm:guardados:v1', json)
    } catch {
      // sin almacenamiento
    }
  }, JSON.stringify(entries))
}

const COMBOS: { width: number; height: number; theme: Theme }[] = [
  { width: 1440, height: 900, theme: 'light' },
  { width: 1440, height: 900, theme: 'dark' },
  { width: 390, height: 844, theme: 'light' },
  { width: 390, height: 844, theme: 'dark' },
]

test.use({ trace: 'off' })

let fichaPath: string | null = null

for (const combo of COMBOS) {
  const tag = `${combo.width}px ${combo.theme === 'dark' ? 'oscuro' : 'claro'}`
  test.describe(`accesibilidad pública · ${tag}`, () => {
    test.use({ viewport: { width: combo.width, height: combo.height } })

    for (const view of PAGES) {
      test(view.name, async ({ page }) => {
        await useTheme(page, combo.theme)
        if (view.path === 'ficha') {
          if (!fichaPath) {
            await portal.search(page, 'Riomar')
            await portal.result(page, 'Apartamento en Riomar').click()
            await page.waitForURL(/\/p\/caribe-hogar\/propiedades\//)
            fichaPath = new URL(page.url()).pathname
          }
          await page.goto(fichaPath)
        } else if (view.path === 'guardados-datos') {
          await seedSaved(page)
          await page.goto('/guardados')
          await expect(page.getByRole('region', { name: 'Ya no están disponibles' })).toBeVisible()
        } else {
          await page.goto(view.path)
        }
        await page.waitForLoadState('networkidle')
        await settle(page)
        await expect(page.locator('html')).toHaveClass(
          combo.theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/,
        )
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(overflow, 'scroll horizontal').toBeLessThanOrEqual(0)
        const label = `${view.name} (${tag})`
        expectNoBlocking(await scan(page, label), label)
      })
    }
  })
}

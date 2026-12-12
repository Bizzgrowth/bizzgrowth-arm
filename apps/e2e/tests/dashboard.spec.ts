import type { Page } from '@playwright/test'
import { E2E_EXTRA } from '../stack/extra-users'
import { apiGet, expect, loginApi, loginAs, test } from './support/fixtures'
import { loginPlatform } from './support/platform'

/*
 * Dashboard rediseñado con los datos de ejemplo del seed, aviso de contacto público
 * faltante y retiro de consignaciones.
 * Las secciones del dashboard son regiones con el nombre de su título (Panel).
 */

interface Stats {
  upcomingAppointments: { id: string; leadName: string | null; phone: string | null }[]
  recentLeads: { id: string; phone: string }[]
}

/** Teléfono completo (sin enmascarar) en el texto visible: +57 300 123 4567, 3001234567… */
const FULL_PHONE = /(\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}/

async function openDashboard(page: Page) {
  await page.goto('/dashboard')
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(
    /^(Buenos días|Buenas tardes|Buenas noches), /,
  )
  await expect(page.getByRole('main').locator('[data-slot="skeleton"]')).toHaveCount(0)
}

test.describe('dashboard', () => {
  test('admin: indicadores, gráficas y widgets con los datos de ejemplo', async ({ page }) => {
    await loginApi(page, 'andina', 'admin')
    await openDashboard(page)
    const main = page.getByRole('main')

    const kpis = main.getByRole('region', { name: 'Indicadores principales' })
    await expect(kpis.getByRole('heading', { level: 3 })).toHaveCount(4)
    await expect(main.getByRole('region', { name: 'Indicadores secundarios' })).toBeVisible()

    // Área de 12 semanas (con su tabla accesible) y cambio de serie Leads → Citas.
    const trend = main.getByRole('region', { name: 'Leads por semana' })
    await expect(trend.locator('svg.recharts-surface')).toBeVisible()
    await expect(
      trend.getByRole('table', { name: 'Leads por semana (últimas 12 semanas)' }).getByRole('row'),
    ).toHaveCount(13)
    await trend.getByRole('radio', { name: 'Citas' }).click()
    await expect(main.getByRole('region', { name: 'Citas por semana' })).toBeVisible()

    // Dona por tipo con su leyenda, embudo y origen de los leads.
    const donut = main.getByRole('region', { name: 'Propiedades por tipo' })
    await expect(donut.locator('svg.recharts-surface')).toBeVisible()
    expect(await donut.getByRole('listitem').count()).toBeGreaterThan(1)
    await expect(
      main.getByRole('region', { name: 'Embudo de leads' }).getByRole('img', {
        name: /^Leads por estado\./,
      }),
    ).toBeVisible()
    await expect(main.getByRole('region', { name: 'Origen de los leads' })).toBeVisible()

    // Widgets con filas (el seed demo trae citas futuras, leads y actividad).
    for (const name of ['Próximas citas', 'Leads recientes', 'Actividad reciente']) {
      const region = main.getByRole('region', { name })
      await region.scrollIntoViewIfNeeded()
      expect(await region.getByRole('listitem').count(), name).toBeGreaterThan(0)
    }
    await expect(main.getByRole('heading', { name: /No pudimos cargar/ })).toHaveCount(0)
  })

  test('read_only: contactos enmascarados en la API y ningún teléfono completo a la vista', async ({
    page,
    browser,
  }) => {
    await loginApi(page, 'andina', 'read_only')
    const stats = await apiGet<Stats>(page, '/v1/dashboard/stats')
    expect(stats.upcomingAppointments.length).toBeGreaterThan(0)
    for (const a of stats.upcomingAppointments) {
      if (a.phone) expect(a.phone, 'teléfono de la cita').toContain('•••')
    }
    for (const l of stats.recentLeads) expect(l.phone, 'teléfono del lead').toContain('•••')

    // El administrador sí los ve completos (la máscara es solo del rol de consulta).
    const ctx = await browser.newContext()
    const admin = await ctx.newPage()
    await loginApi(admin, 'andina', 'admin')
    const full = await apiGet<Stats>(admin, '/v1/dashboard/stats')
    expect(full.recentLeads.some((l) => !l.phone.includes('•'))).toBe(true)
    await ctx.close()

    await openDashboard(page)
    const main = page.getByRole('main')
    await main.getByRole('region', { name: 'Escalaciones pendientes' }).scrollIntoViewIfNeeded()
    expect(await main.textContent()).not.toMatch(FULL_PHONE)
    // Solo lectura: sin acciones de escritura.
    await expect(main.getByRole('link', { name: 'Nueva propiedad' })).toHaveCount(0)
  })
})

test.describe('contacto público', () => {
  test('sin número de contacto: el panel avisa y lleva a Configuración › General', async ({
    page,
  }) => {
    // "Plataforma E2E" (stack/platform-seed.ts) se registró sin WhatsApp ni teléfono.
    await loginPlatform(page)
    await page.goto('/dashboard')
    const notice = page.getByRole('status').filter({
      hasText: 'Tu inmobiliaria no se muestra en el portal.',
    })
    await expect(notice).toBeVisible()
    await notice.getByRole('link', { name: 'Completar ahora' }).click()
    await page.waitForURL(/\/settings\?tab=general/)
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  })

  test('con número: sin aviso en el panel', async ({ page }) => {
    await loginApi(page, 'andina', 'admin')
    await openDashboard(page)
    await expect(page.getByText('Tu inmobiliaria no se muestra en el portal.')).toHaveCount(0)
    // La inmobiliaria nueva (aprobada con su número, como exige la consola) tampoco lo ve.
    // Salir del panel antes de borrar la sesión: si no, una consulta en vuelo (reportes) da 401.
    await page.goto('about:blank')
    await page.context().clearCookies()
    await loginAs(page, { email: E2E_EXTRA.newTenant.email, password: E2E_EXTRA.password })
    await openDashboard(page)
    await expect(page.getByText('Tu inmobiliaria no se muestra en el portal.')).toHaveCount(0)
  })
})

test.describe('consignaciones retiradas', () => {
  const PATHS = [
    '/dashboard',
    '/properties',
    '/leads',
    '/owners',
    '/settings?tab=general',
    '/conectores?tab=integrations',
    '/settings?tab=team',
    '/empleado-ia?tab=automations',
  ]

  test('ningún rastro de "consignaciones" en el panel ni en el portal', async ({ page }) => {
    await loginApi(page, 'andina', 'admin')
    for (const path of PATHS) {
      await page.goto(path)
      await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible()
      await expect(page.locator('main [data-slot="skeleton"]')).toHaveCount(0)
      const text = await page.locator('body').textContent()
      expect(text, path).not.toMatch(/consignaci|sumeria/i)
    }
    // Las integraciones que se quedan (Wasi y Notion) están en Conectores.
    await page.goto('/conectores?tab=integrations')
    await expect(page.getByRole('main').getByText(/^Wasi/).first()).toBeVisible()
    await expect(
      page
        .getByRole('main')
        .getByText(/^Notion/)
        .first(),
    ).toBeVisible()

    await page.context().clearCookies()
    for (const path of ['/', '/inmobiliarias', '/publica-con-nosotros']) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      expect(await page.locator('body').textContent(), path).not.toMatch(/consignaci|sumeria/i)
    }
  })
})

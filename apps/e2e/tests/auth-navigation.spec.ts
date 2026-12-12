import {
  expect,
  loginApi,
  loginUi,
  type Role,
  TENANTS,
  type TenantKey,
  test,
} from './support/fixtures'

/*
 * Login/logout y navegación de TODOS los módulos del panel con las 2 inmobiliarias y los 3
 * roles, sin errores de consola (fixture `consoleGuard`), y paridad de permisos en la UI:
 * lo que un rol no puede ver no aparece (ni por menú ni por URL directa).
 */

const ROLES: Role[] = ['admin', 'agent', 'read_only']
const TENANT_KEYS: TenantKey[] = ['andina', 'caribe']

/** Módulos de la barra lateral que ve cada rol (matriz de packages/contracts/permissions.ts). */
const MODULES: Record<Role, string[]> = {
  admin: [
    'Dashboard',
    'Propiedades',
    'Leads',
    'Escalaciones',
    'Citas',
    'Propietarios',
    'Importar',
    'Monitor',
    'Configuración',
  ],
  agent: [
    'Dashboard',
    'Propiedades',
    'Leads',
    'Escalaciones',
    'Citas',
    'Propietarios',
    'Importar',
    'Configuración',
  ],
  read_only: ['Dashboard', 'Propiedades', 'Leads', 'Escalaciones', 'Citas', 'Propietarios'],
}

for (const tenant of TENANT_KEYS) {
  for (const role of ROLES) {
    test(`${tenant}/${role}: login, todos los módulos sin errores y logout rápido`, async ({
      page,
    }) => {
      await loginUi(page, tenant, role)
      const sidebar = page.getByRole('complementary', { name: 'Barra lateral' })
      await expect(
        sidebar.getByRole('link', {
          name: new RegExp(`^${TENANTS[tenant].name}\\s*: ir al dashboard$`),
        }),
      ).toBeVisible()

      const nav = sidebar.getByRole('link')
      for (const label of MODULES[role]) {
        // El enlace puede llevar su contador («Citas, 49 citas nuevas», «Bandeja, 3 sin leer»).
        await sidebar.getByRole('link', { name: new RegExp(`^${label}(\\s*,.*)?$`) }).click()
        const main = page.getByRole('main')
        await expect(main.getByRole('heading', { level: 1 }).first()).toBeVisible()
        // Ningún módulo debe quedar en estado de error al cargar.
        await expect(main.getByRole('heading', { name: /No pudimos cargar/ })).toHaveCount(0)
      }
      // Que el último módulo termine de cargar antes de cerrar sesión (si no, su consulta da 401).
      await page.waitForLoadState('networkidle')
      if (role !== 'admin') await expect(nav.filter({ hasText: /^Monitor$/ })).toHaveCount(0)
      if (role === 'read_only') {
        await expect(nav.filter({ hasText: /^Importar$/ })).toHaveCount(0)
        // ninguna sección de Configuración es de solo lectura (sí «Mi cuenta»).
        await expect(nav.filter({ hasText: /^Configuración$/ })).toHaveCount(0)
      }

      // Cerrar sesión: < 1 s desde el clic hasta estar en /login.
      await sidebar.getByRole('button', { name: /^Cuenta de .*: abrir menú$/ }).click()
      const item = page.getByRole('menuitem', { name: 'Cerrar sesión' })
      await expect(item).toBeVisible()
      const started = Date.now()
      await item.click()
      await page.waitForURL(/\/login/)
      const elapsed = Date.now() - started
      expect(elapsed, `cerrar sesión tardó ${elapsed} ms`).toBeLessThan(1000)
      // La sesión ya no existe: volver al panel redirige a /login.
      await page.goto('/dashboard')
      await page.waitForURL(/\/login/)
    })
  }
}

test.describe('paridad de permisos en la UI', () => {
  test('el asesor no ve Monitor, Facturación ni API keys (ni por URL)', async ({ page }) => {
    await loginApi(page, 'andina', 'agent')
    await page.goto('/settings')
    const tabs = page.getByRole('main').getByRole('tab')
    await expect(tabs.first()).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Facturación' })).toHaveCount(0)
    await page.goto('/conectores')
    await expect(page.getByRole('main').getByRole('tab').first()).toBeVisible()
    await expect(page.getByRole('tab', { name: /API keys/ })).toHaveCount(0)
    await expect(page.getByRole('tab', { name: 'Integraciones' })).toHaveCount(0)
    // URL directa a una sección oculta: cae en la primera visible, nunca muestra la oculta.
    await page.goto('/conectores?tab=api')
    await expect(page.getByRole('tab', { name: /API keys/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: /API keys/ })).toHaveCount(0)
    await page.goto('/settings?tab=billing')
    await expect(page.getByRole('heading', { name: /Facturación|Plan/ })).toHaveCount(0)
    await page.goto('/monitor')
    await expect(page.getByRole('heading', { level: 1, name: 'Monitor' })).toHaveCount(0)
  })

  test('el administrador sí ve API keys y Monitor', async ({ page }) => {
    await loginApi(page, 'caribe', 'admin')
    await page.goto('/conectores')
    await expect(page.getByRole('tab', { name: 'API keys y webhooks' })).toBeVisible()
    await page.goto('/monitor')
    await expect(page.getByRole('heading', { level: 1, name: 'Monitor' })).toBeVisible()
  })

  test('read_only no puede escribir: sin botones de crear y la API lo rechaza', async ({
    page,
    consoleGuard,
  }) => {
    await loginApi(page, 'andina', 'read_only')
    await page.goto('/properties')
    await expect(page.getByRole('heading', { level: 1, name: 'Propiedades' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Nueva propiedad' })).toHaveCount(0)
    await page.goto('/leads')
    await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Nuevo lead' })).toHaveCount(0)
    await page.goto('/escalations')
    await expect(page.getByRole('heading', { level: 1, name: 'Escalaciones' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Nueva escalación' })).toHaveCount(0)
    await page.goto('/appointments')
    await expect(page.getByRole('heading', { level: 1, name: 'Citas' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Nueva cita' })).toHaveCount(0)
    // URL directa al formulario de creación: no se muestra el formulario.
    consoleGuard.allow(/40[34]/)
    await page.goto('/properties/new')
    await expect(page.getByRole('button', { name: 'Crear propiedad' })).toHaveCount(0)
    // Y la API rechaza la escritura aunque se salte la UI.
    const res = await page.request.post('/api/v1/properties', {
      data: { title: 'No debería crearse', propertyType: 'house', operationType: 'sale', price: 1 },
      headers: { Origin: new URL(page.url()).origin },
    })
    expect(res.status()).toBe(403)
  })
})

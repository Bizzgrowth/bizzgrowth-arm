import { test as base, type ConsoleMessage, expect, type Page } from '@playwright/test'
import { WEB_URL } from '../../stack/stack'

/*
 * Datos del seed (apps/api/src/db/seed/README.md): 2 inmobiliarias × 3 roles.
 * Selectores SIEMPRE por rol y nombre accesible (nunca por clases): ver ./portal.ts para los
 * del portal público, que está en rediseño.
 */
export type Role = 'admin' | 'agent' | 'read_only'
export type TenantKey = 'andina' | 'caribe'

export const TENANTS: Record<TenantKey, { name: string; slug: string; domain: string }> = {
  andina: {
    name: 'Andina Propiedades',
    slug: 'andina-propiedades',
    domain: 'andina-propiedades.test',
  },
  caribe: { name: 'Caribe Hogar', slug: 'caribe-hogar', domain: 'caribe-hogar.test' },
}

const LOCAL: Record<Role, string> = { admin: 'admin', agent: 'agente', read_only: 'consulta' }
const PASSWORDS: Record<Role, string> = {
  admin: 'Admin123!Dev',
  agent: 'Agente123!Dev',
  read_only: 'Lectura123!Dev',
}

export function userOf(tenant: TenantKey, role: Role) {
  return { email: `${LOCAL[role]}@${TENANTS[tenant].domain}`, password: PASSWORDS[role] }
}

/** Inicio de sesión por la interfaz (formulario de /login). */
export async function loginUi(page: Page, tenant: TenantKey, role: Role) {
  const { email, password } = userOf(tenant, role)
  await page.goto('/login')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'))
}

/** Inicio de sesión rápido por la API (misma cookie que la interfaz). */
export async function loginApi(page: Page, tenant: TenantKey, role: Role) {
  await loginAs(page, userOf(tenant, role))
}

/** Inicio de sesión por la API con cualquier cuenta (p. ej. las extra de stack/extra-users.ts). */
export async function loginAs(
  page: Page,
  { email, password }: { email: string; password: string },
) {
  const res = await page.request.post('/api/auth/sign-in/email', {
    data: { email, password },
    headers: { Origin: WEB_URL },
  })
  expect(res.status(), `login ${email}`).toBe(200)
}

/** GET a la API con la sesión del navegador (`data` del sobre `{success,data}`). */
export async function apiGet<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(`/api${path}`, { headers: { Origin: WEB_URL } })
  expect(res.status(), `GET ${path}`).toBe(200)
  return ((await res.json()) as { data: T }).data
}

/**
 * Errores ajenos a la app en este entorno: el stack E2E no tiene el servidor de teselas del mapa
 * propio (`/tiles`, perfil `mapa`), así que fallan las teselas y MapLibre lo registra desde su
 * chunk (`map-core-*.js` o, en la ficha, `location-map-impl-*.js`: su `AJAXError`). Todo lo demás
 * cuenta como error.
 */
const IGNORED_RESOURCES = [
  /\/tiles\//,
  /\/assets\/map-core-[\w-]+\.js/,
  /\/assets\/location-map-impl-[\w-]+\.js/,
]

/** Errores esperados en una prueba (p. ej. 404 al abrir un recurso de otra inmobiliaria). */
export interface ConsoleGuard {
  allow(pattern: RegExp): void
  errors: string[]
}

export const test = base.extend<{ consoleGuard: ConsoleGuard }>({
  // Toda prueba falla si la página registra errores de consola o excepciones no capturadas.
  consoleGuard: [
    async ({ page }, use) => {
      const allowed: RegExp[] = []
      const errors: string[] = []
      page.on('console', (m: ConsoleMessage) => {
        if (m.type() !== 'error') return
        // En "Failed to load resource" la ubicación es la URL del recurso que falló.
        const where = m.location().url || page.url()
        if (IGNORED_RESOURCES.some((re) => re.test(where))) return
        const text = `${m.text()} @ ${where}`
        if (!allowed.some((re) => re.test(text))) errors.push(text)
      })
      page.on('pageerror', (e) => errors.push(`excepción: ${e.message} @ ${page.url()}`))
      await use({ allow: (re) => allowed.push(re), errors })
      expect(errors, 'errores de consola en la página').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** Nombre único por corrida (las pruebas escriben en la base sembrada). */
export const uniq = (prefix: string) => `${prefix} ${Date.now().toString(36)}`

/** Navega por la barra lateral (como un usuario) y espera el título de la página. */
export async function openModule(page: Page, label: string) {
  await page
    .getByRole('complementary', { name: 'Barra lateral' })
    .getByRole('link', { name: label, exact: true })
    .click()
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible()
}

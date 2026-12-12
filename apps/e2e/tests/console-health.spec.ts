import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { settle, type Theme, useTheme } from './support/a11y'
import { expect, loginApi, type Role, test } from './support/fixtures'
import { loginPlatform } from './support/platform'

/*
 * SALUD DEL PANEL EN EL NAVEGADOR. Recorre las vistas que más se usan con cada rol (y la
 * consola de plataforma con el superadministrador) y falla si:
 *  - la consola registra un error o una excepción (lo vigila el fixture `consoleGuard`);
 *  - React avisa algo (`Warning: …`: claves repetidas, setState en un componente desmontado,
 *    props inválidas…) o la consola registra cualquier advertencia de la app;
 *  - una petición a la API responde 5xx o 4xx (las vistas solo piden lo que el rol puede ver:
 *    un 403/404 es una petición de más, paridad rota entre la interfaz y la API), o falla en red.
 * Con `E2E_CAPTURAS=<carpeta>` guarda capturas a 1440 y 390 px en claro y oscuro (nunca dentro
 * del repositorio: p. ej. `.cache/capturas`, que git ignora).
 */

const VIEWS = [
  { name: 'propiedades', path: '/properties' },
  { name: 'bandeja', path: '/bandeja' },
  { name: 'leads', path: '/leads' },
  { name: 'citas', path: '/appointments' },
  { name: 'configuracion', path: '/settings' },
]

const PLATFORM_VIEWS = [
  { name: 'plataforma', path: '/plataforma' },
  { name: 'plataforma-solicitudes', path: '/plataforma/solicitudes' },
  { name: 'plataforma-inmobiliarias', path: '/plataforma/inmobiliarias' },
  { name: 'plataforma-moderacion', path: '/plataforma/moderacion' },
  { name: 'plataforma-ia', path: '/plataforma/ia' },
  { name: 'plataforma-auditoria', path: '/plataforma/auditoria' },
]

/** Recursos ajenos a la app en E2E: el servidor de teselas del mapa no existe en este stack. */
const IGNORED = [/\/tiles\//, /\/assets\/map-core-[\w-]+\.js/]
/** Avisos de la consola que no son de la app (herramientas del navegador). */
const IGNORED_WARNINGS = [
  /Download the React DevTools/,
  // La configuración de E2E bloquea el Service Worker a propósito (`serviceWorkers: 'block'`).
  /Service Worker registration blocked by Playwright/,
  // Heurística de rendimiento de Chrome: si la SPA tarda >3 s tras `load` en pintar texto (máquina
  // cargada), avisa que las fuentes precargadas «no se usaron». Intermitente (1 de 5 corridas, con
  // carga 12): no es un error de la app y volvería inestable la prueba.
  /was preloaded using link preload but not used within a few seconds/,
]

const CAPTURAS = process.env.E2E_CAPTURAS

interface Health {
  problems: string[]
}

function watch(page: Page): Health {
  const health: Health = { problems: [] }
  page.on('console', (m) => {
    if (m.type() !== 'warning') return
    const text = m.text()
    if (IGNORED_WARNINGS.some((re) => re.test(text))) return
    if (IGNORED.some((re) => re.test(m.location().url))) return
    health.problems.push(`advertencia: ${text.slice(0, 300)} @ ${page.url()}`)
  })
  page.on('response', (res) => {
    const url = res.url()
    if (!url.includes('/api/') || IGNORED.some((re) => re.test(url))) return
    if (res.status() >= 400)
      health.problems.push(`${res.request().method()} ${url} → ${res.status()} @ ${page.url()}`)
  })
  page.on('requestfailed', (req) => {
    const url = req.url()
    const reason = req.failure()?.errorText ?? ''
    // Las cancelaciones (navegar mientras carga, SSE al salir) no son fallos.
    if (IGNORED.some((re) => re.test(url)) || /ERR_ABORTED|NS_BINDING_ABORTED/.test(reason)) return
    health.problems.push(`falló ${req.method()} ${url}: ${reason} @ ${page.url()}`)
  })
  return health
}

async function capture(page: Page, label: string) {
  if (!CAPTURAS) return
  mkdirSync(CAPTURAS, { recursive: true })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await settle(page)
    await page.screenshot({ path: path.join(CAPTURAS, `${label}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1440, height: 900 })
}

async function visit(
  page: Page,
  views: { name: string; path: string }[],
  who: string,
  theme: Theme,
) {
  for (const view of views) {
    await page.goto(view.path)
    await settle(page)
    // Un respiro para las peticiones que salen después de pintar (contadores, tiempo real).
    await page.waitForTimeout(800)
    await capture(page, `${who}-${view.name}-${theme}`)
  }
}

for (const role of ['admin', 'agent', 'read_only'] as Role[]) {
  test(`consola limpia y sin peticiones fallidas: ${role}`, async ({ page }) => {
    const health = watch(page)
    await useTheme(page, role === 'admin' ? 'dark' : 'light')
    await loginApi(page, 'andina', role)
    await visit(page, VIEWS, role, role === 'admin' ? 'dark' : 'light')
    if (role === 'admin' && CAPTURAS) {
      await useTheme(page, 'light')
      await visit(page, VIEWS, role, 'light')
    }
    expect(health.problems).toEqual([])
  })
}

test('consola limpia y sin peticiones fallidas: superadministrador', async ({ page }) => {
  const health = watch(page)
  await useTheme(page, 'light')
  await loginPlatform(page)
  await visit(page, PLATFORM_VIEWS, 'superadmin', 'light')
  expect(health.problems).toEqual([])
})

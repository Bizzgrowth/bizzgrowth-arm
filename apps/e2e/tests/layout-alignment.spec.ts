import type { Cookie, Page } from '@playwright/test'
import { animationsDone, useTheme } from './support/a11y'
import {
  detectMisalignment,
  type Finding,
  type FindingKind,
  shootFindings,
} from './support/alignment'
import { apiGet, expect, loginApi, test } from './support/fixtures'
import { loginPlatform } from './support/platform'

/*
 * ALINEACIÓN DE FORMULARIOS: recorre el panel (admin), la consola (superadministrador) y
 * lo público a 1440 y 390 px, abre los diálogos y hojas principales y falla si dos campos de una
 * misma fila quedan desfasados más de 2 px (etiquetas, controles o alturas), si un campo corto se
 * estira a más de medio formulario, si tarjetas hermanas tienen alturas distintas o si la acción
 * de un encabezado con subtítulo no queda con su título. Regla y detalle:
 * docs/arquitectura/FRONTEND.md › «Formularios: alineación». Hallazgos en JSON por líneas con
 * `LAYOUT_REPORT=<archivo>` y capturas en `LAYOUT_SHOTS=<carpeta>`.
 */

type Paged = { items: { id: string }[] }

interface Ids {
  property: string
  lead: string
  escalation: string
  appointment: string
  /** Consola: una inmobiliaria del seed (abre su hoja con `?id=`). */
  tenant: string
}

interface View {
  name: string
  path: (ids: Ids) => string
  /** Abre un diálogo u hoja; devuelve el selector a medir (por defecto, la página). */
  act?: (page: Page) => Promise<string | undefined>
  who: 'admin' | 'platform' | 'public'
}

const dialogFromMenu = async (page: Page, item: RegExp, title: RegExp) => {
  await page.getByRole('menuitem', { name: item }).click()
  await expect(page.getByRole('dialog', { name: title })).toBeVisible()
  return '[role="dialog"]'
}

const dialog = async (page: Page, opener: RegExp, title: RegExp) => {
  await page.getByRole('button', { name: opener }).first().click()
  await expect(page.getByRole('dialog', { name: title })).toBeVisible()
  return '[role="dialog"]'
}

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

const VIEWS: View[] = [
  { who: 'admin', name: 'dashboard', path: () => '/dashboard' },
  { who: 'admin', name: 'propiedades', path: () => '/properties' },
  { who: 'admin', name: 'propiedad nueva', path: () => '/properties/new' },
  { who: 'admin', name: 'propiedad detalle', path: (i) => `/properties/${i.property}` },
  { who: 'admin', name: 'propiedad editar', path: (i) => `/properties/${i.property}/edit` },
  { who: 'admin', name: 'leads', path: () => '/leads' },
  { who: 'admin', name: 'lead nuevo', path: () => '/leads/new' },
  { who: 'admin', name: 'lead detalle', path: (i) => `/leads/${i.lead}` },
  { who: 'admin', name: 'lead editar', path: (i) => `/leads/${i.lead}/edit` },
  { who: 'admin', name: 'escalaciones', path: () => '/escalations' },
  {
    who: 'admin',
    name: 'escalación nueva (diálogo)',
    path: () => '/escalations',
    act: (page) => dialog(page, /Nueva escalación/, /Nueva escalación/),
  },
  { who: 'admin', name: 'escalación detalle', path: (i) => `/escalations/${i.escalation}` },
  { who: 'admin', name: 'citas', path: () => '/appointments' },
  { who: 'admin', name: 'cita nueva', path: () => '/appointments/new' },
  { who: 'admin', name: 'cita detalle', path: (i) => `/appointments/${i.appointment}` },
  { who: 'admin', name: 'cita editar', path: (i) => `/appointments/${i.appointment}/edit` },
  { who: 'admin', name: 'disponibilidad de visitas', path: () => '/appointments/availability' },
  { who: 'admin', name: 'propietarios', path: () => '/owners' },
  {
    who: 'admin',
    name: 'propietario nuevo (diálogo)',
    path: () => '/owners',
    act: (page) => dialog(page, /Nuevo propietario/, /Nuevo propietario/),
  },
  { who: 'admin', name: 'importar', path: () => '/imports' },
  { who: 'admin', name: 'bandeja', path: () => '/bandeja' },
  {
    who: 'admin',
    name: 'bandeja: nuevo chat (diálogo)',
    path: () => '/bandeja',
    act: (page) => dialog(page, /^Nuevo chat$/, /Nuevo chat/),
  },
  { who: 'admin', name: 'monitor', path: () => '/monitor' },
  ...SECTIONS.map(([name, path]): View => ({ who: 'admin', name, path: () => path })),
  {
    who: 'admin',
    name: 'configuración: invitar usuario (diálogo)',
    path: () => '/settings?tab=team',
    act: (page) => dialog(page, /Invitar usuario/, /Invitar usuario/),
  },
  {
    who: 'admin',
    name: 'citas › agenda: nueva fecha especial (diálogo)',
    path: () => '/appointments/agenda',
    act: (page) => dialog(page, /Nueva fecha/, /Nueva fecha especial/),
  },
  {
    who: 'admin',
    name: 'citas › agenda: horario de un asesor (diálogo)',
    path: () => '/appointments/agenda',
    // el horario de cada asesor se abre desde su menú «⋯».
    act: async (page) => {
      await page
        .getByRole('button', { name: /^Acciones de / })
        .first()
        .click()
      return dialogFromMenu(page, /^(Editar|Ver) horario$/, /Horario de visitas de/)
    },
  },
  {
    who: 'admin',
    name: 'lead: unir con otro (diálogo)',
    path: (i) => `/leads/${i.lead}`,
    act: (page) => dialog(page, /Unir con otro/, /Unir con otro cliente/),
  },
  {
    who: 'admin',
    name: 'conectores: crear API key (diálogo)',
    path: () => '/conectores?tab=api',
    act: (page) => dialog(page, /Crear API key/, /API key/i),
  },
  {
    who: 'admin',
    name: 'conectores: crear webhook (diálogo)',
    path: () => '/conectores?tab=api',
    act: (page) => dialog(page, /Crear webhook/, /webhook/i),
  },
  {
    who: 'admin',
    name: 'configuración: agregar destino de avisos',
    path: () => '/settings?tab=notifications',
    act: async (page) => {
      await page.getByRole('button', { name: 'Agregar destino' }).first().click()
      return undefined
    },
  },
  { who: 'platform', name: 'plataforma: solicitudes', path: () => '/plataforma/solicitudes' },
  { who: 'platform', name: 'plataforma: inmobiliarias', path: () => '/plataforma/inmobiliarias' },
  {
    who: 'platform',
    name: 'plataforma: ficha de inmobiliaria (hoja)',
    path: (i) => `/plataforma/inmobiliarias?id=${i.tenant}`,
    act: async (page) => {
      await expect(page.getByRole('dialog')).toBeVisible()
      return '[role="dialog"]'
    },
  },
  { who: 'platform', name: 'plataforma: moderación', path: () => '/plataforma/moderacion' },
  { who: 'platform', name: 'plataforma: IA', path: () => '/plataforma/ia' },
  {
    who: 'platform',
    name: 'plataforma: IA, agregar destino',
    path: () => '/plataforma/ia',
    act: async (page) => {
      await page.getByRole('button', { name: 'Agregar destino' }).first().click()
      return undefined
    },
  },
  { who: 'platform', name: 'plataforma: auditoría', path: () => '/plataforma/auditoria' },
  { who: 'public', name: 'portal', path: () => '/' },
  { who: 'public', name: 'catálogo de inmobiliaria', path: () => '/p/andina-propiedades' },
  { who: 'public', name: 'guardados', path: () => '/guardados' },
  { who: 'public', name: 'publica con nosotros', path: () => '/publica-con-nosotros' },
  { who: 'public', name: 'login', path: () => '/login' },
  { who: 'public', name: 'olvidé mi contraseña', path: () => '/forgot-password' },
]

/**
 * Excepciones justificadas: `ruta|tipo|texto` que el diseño quiere así. Cada una con su motivo.
 * (Vacía = cero desfases tolerados.)
 */
const EXCEPTIONS: { view: RegExp; kind: FindingKind; text: RegExp; why: string }[] = []

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]

test.use({ trace: 'off' })
test.setTimeout(120_000)

const NO_IDS: Ids = {
  property: '',
  lead: '',
  escalation: '',
  appointment: '',
  tenant: '',
}

let platformIds: Ids | null = null
async function seedPlatformIds(page: Page): Promise<Ids> {
  if (platformIds) return platformIds
  const t = await apiGet<Paged>(page, '/platform/tenants?pageSize=1')
  const tenant = t.items[0]?.id
  if (!tenant) throw new Error('el seed no tiene inmobiliarias')
  platformIds = { ...NO_IDS, tenant }
  return platformIds
}

let ids: Ids | null = null
async function seedIds(page: Page): Promise<Ids> {
  if (ids) return ids
  const [p, l, e, a] = await Promise.all([
    apiGet<Paged>(page, '/v1/properties?pageSize=1'),
    apiGet<Paged>(page, '/v1/leads?pageSize=1'),
    apiGet<Paged>(page, '/v1/escalations?pageSize=1'),
    apiGet<Paged>(page, '/v1/appointments?pageSize=1'),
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
    appointment: pick(a, 'citas'),
    tenant: '',
  }
  return ids
}

/**
 * Sesión reutilizada entre pruebas (mismo proceso: `workers: 1`): el superadministrador necesita
 * un código TOTP nuevo en cada inicio de sesión y solo hay uno por paso de 30 s.
 */
const sessions = new Map<View['who'], Cookie[]>()
async function login(page: Page, who: View['who']) {
  if (who === 'public') return
  const cached = sessions.get(who)
  if (cached) {
    await page.context().addCookies(cached)
    return
  }
  if (who === 'platform') await loginPlatform(page)
  else await loginApi(page, 'andina', 'admin')
  sessions.set(who, await page.context().cookies())
}

/** Espera a que la vista termine de cargar (título, sin esqueletos ni animaciones). */
async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined)
  await expect(page.getByRole('heading', { level: 1 }).first())
    .toBeVisible({ timeout: 8_000 })
    .catch(() => undefined)
  await expect(page.locator('[aria-busy="true"]'))
    .toHaveCount(0, { timeout: 6_000 })
    .catch(() => undefined)
  await expect(page.locator('[data-slot="skeleton"]'))
    .toHaveCount(0, { timeout: 6_000 })
    .catch(() => undefined)
  await animationsDone(page)
}

const format = (f: Finding) =>
  `[${f.kind}] ${f.diff}${f.kind === 'corto' ? ' %' : ' px'} · ${f.texts.join(' | ')} · ${f.where}`

for (const vp of VIEWPORTS) {
  test.describe(`alineación de formularios · ${vp.width}px`, () => {
    test.use({ viewport: vp })

    for (const view of VIEWS) {
      test(view.name, async ({ page }) => {
        await useTheme(page, 'light')
        await login(page, view.who)
        const path = view.path(
          view.who === 'admin'
            ? await seedIds(page)
            : view.who === 'platform'
              ? await seedPlatformIds(page)
              : NO_IDS,
        )
        await page.goto(path)
        await settle(page)
        const scope = view.act ? await view.act(page) : undefined
        if (view.act) await animationsDone(page)
        const all = await detectMisalignment(page, scope ?? null)
        const findings = all.filter(
          (f) =>
            !EXCEPTIONS.some(
              (x) =>
                x.view.test(view.name) && x.kind === f.kind && x.text.test(f.texts.join(' | ')),
            ),
        )
        const label = `${view.name} (${vp.width}px)`
        await shootFindings(page, label, findings)
        expect(findings.map(format), `desfases en ${label}`).toEqual([])
      })
    }
  })
}

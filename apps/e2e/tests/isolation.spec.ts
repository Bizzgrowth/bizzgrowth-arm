import type { Page } from '@playwright/test'
import { apiGet, expect, loginApi, type Role, test } from './support/fixtures'

/*
 * Aislamiento entre inmobiliarias: Caribe Hogar NUNCA ve datos de Andina Propiedades, ni en los
 * listados ni por URL directa (la API responde el mismo 404 que para un id inexistente y la UI
 * muestra "no encontrado"). Se prueba con los 3 roles de Caribe.
 */

interface Ids {
  property: { id: string; title: string }
  lead: { id: string; name: string }
  appointment: string
  escalation: { id: string; reason: string }
}

type List<T> = { items: T[] }

let andina: Ids

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await loginApi(page, 'andina', 'admin')
  const props = await apiGet<List<{ id: string; title: string }>>(page, '/v1/properties?pageSize=1')
  const leads = await apiGet<List<{ id: string; name: string }>>(page, '/v1/leads?pageSize=1')
  const appts = await apiGet<List<{ id: string }>>(page, '/v1/appointments?pageSize=1')
  const escs = await apiGet<List<{ id: string; reason: string }>>(
    page,
    '/v1/escalations?pageSize=1',
  )
  const [p, l, a, e] = [props.items[0], leads.items[0], appts.items[0], escs.items[0]]
  if (!p || !l || !a || !e) throw new Error('el seed de Andina no tiene datos')
  andina = { property: p, lead: l, appointment: a.id, escalation: e }
  await ctx.close()
})

/** Estado "no existe / no encontrado" de una ficha (cada módulo lo redacta distinto). */
const notFound = (page: Page) =>
  page
    .getByRole('main')
    .getByText(/no existe|no encontrad|No pudimos cargar/i)
    .first()

const ROLES: Role[] = ['admin', 'agent', 'read_only']

for (const role of ROLES) {
  test(`caribe/${role}: los datos de Andina no existen (listados y URL directa → 404)`, async ({
    page,
    consoleGuard,
  }) => {
    // Los 404 de la API al abrir un recurso ajeno son el comportamiento esperado.
    consoleGuard.allow(/status of 404/)
    await loginApi(page, 'caribe', role)

    // API: id ajeno = 404 genérico, idéntico al de un id inexistente.
    const missing = await page.request.get(
      '/api/v1/properties/00000000-0000-4000-8000-000000000000',
    )
    for (const path of [
      `/v1/properties/${andina.property.id}`,
      `/v1/leads/${andina.lead.id}`,
      `/v1/appointments/${andina.appointment}`,
      `/v1/escalations/${andina.escalation.id}`,
    ]) {
      const res = await page.request.get(`/api${path}`)
      expect(res.status(), path).toBe(404)
      expect(await res.json(), path).toEqual(await missing.json())
    }

    // UI por URL directa: pantalla de "no encontrado", sin datos de Andina.
    await page.goto(`/properties/${andina.property.id}`)
    await expect(page.getByRole('heading', { name: 'Propiedad no encontrada' })).toBeVisible()
    await expect(page.getByText(andina.property.title)).toHaveCount(0)
    await page.goto(`/leads/${andina.lead.id}`)
    await expect(notFound(page)).toBeVisible()
    await expect(page.getByText(andina.lead.name)).toHaveCount(0)
    await page.goto(`/appointments/${andina.appointment}`)
    await expect(notFound(page)).toBeVisible()
    await page.goto(`/escalations/${andina.escalation.id}`)
    await expect(notFound(page)).toBeVisible()
    await expect(page.getByText(andina.escalation.reason)).toHaveCount(0)

    // Listados: solo inventario propio.
    await page.goto('/properties')
    await expect(page.getByRole('heading', { level: 1, name: 'Propiedades' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Penthouse en Riomar' })).toBeVisible()
    await expect(page.getByRole('link', { name: andina.property.title })).toHaveCount(0)
    await page.goto('/leads')
    await expect(page.getByRole('heading', { level: 1, name: 'Leads' })).toBeVisible()
    await expect(page.getByText(andina.lead.name)).toHaveCount(0)
  })
}

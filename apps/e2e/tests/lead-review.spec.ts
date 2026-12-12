import type { Page } from '@playwright/test'
import { apiGet, expect, loginApi, type TenantKey, test } from './support/fixtures'

/*
 * Revisión humana de leads, de punta a punta. el «Me interesa» del portal se
 * retiró (ya no entran leads sin verificar desde la web; los históricos los cubre la API en
 * `tests/modules/leads/verification.int.test.ts`):
 *  - el asistente nunca cierra un lead: deja una sugerencia de cierre con su evidencia que un
 *    humano confirma o descarta; solo lectura la ve sin botones.
 * El seed deja UNA sugerencia pendiente por inmobiliaria (seed/lead-review.ts): Andina la
 * descarta y Caribe la confirma. Con E2E_EXTERNAL_STACK=1, `npm run e2e:stack:up` las renueva.
 */

type Lead = {
  id: string
  name: string | null
  status: string
  verified: boolean
  verifiedVia: string | null
  closeSuggestion: { suggestedStatus: string } | null
}
type Leads = { items: Lead[]; total: number }

async function pendingSuggestion(page: Page): Promise<Lead> {
  const list = await apiGet<Leads>(page, '/v1/leads?closeSuggestion=pending&pageSize=5')
  const lead = list.items[0]
  if (!lead) throw new Error('el seed no tiene sugerencias de cierre pendientes')
  return apiGet<Lead>(page, `/v1/leads/${lead.id}`)
}

const suggestionNotice = (page: Page) =>
  page.getByRole('status', { name: 'Cierre sugerido por el Empleado IA' })

async function openLead(page: Page, id: string) {
  await page.goto(`/leads/${id}`)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible()
}

test.describe('sugerencias de cierre del asistente', () => {
  test('solo lectura ve la sugerencia y su evidencia, sin botones', async ({ page }) => {
    await loginApi(page, 'andina', 'read_only')
    const lead = await pendingSuggestion(page)
    await openLead(page, lead.id)
    const notice = suggestionNotice(page)
    await expect(notice).toContainText('El estado no ha cambiado.')
    await expect(notice.getByRole('button')).toHaveCount(0)
  })

  const cases: { tenant: TenantKey; action: 'Descartar' | 'Confirmar' }[] = [
    { tenant: 'andina', action: 'Descartar' },
    { tenant: 'caribe', action: 'Confirmar' },
  ]
  for (const { tenant, action } of cases) {
    test(`${tenant}: el administrador la ${action === 'Descartar' ? 'descarta' : 'confirma'}`, async ({
      page,
    }) => {
      await loginApi(page, tenant, 'admin')
      const lead = await pendingSuggestion(page)
      expect(lead.status).not.toBe(lead.closeSuggestion?.suggestedStatus)
      await openLead(page, lead.id)
      const notice = suggestionNotice(page)
      await expect(notice.getByRole('blockquote')).toBeVisible()
      const button =
        action === 'Descartar'
          ? notice.getByRole('button', { name: 'Descartar' })
          : notice.getByRole('button', { name: /^Confirmar como / })
      await button.click()
      await expect(notice).toHaveCount(0)

      const after = await apiGet<Lead>(page, `/v1/leads/${lead.id}`)
      expect(after.closeSuggestion).toBeNull()
      if (action === 'Descartar') expect(after.status).toBe(lead.status)
      else expect(after.status).toBe(lead.closeSuggestion?.suggestedStatus)
      // Ya no figura entre las pendientes.
      const left = await apiGet<Leads>(page, '/v1/leads?closeSuggestion=pending&pageSize=5')
      expect(left.items.map((l) => l.id)).not.toContain(lead.id)
    })
  }
})

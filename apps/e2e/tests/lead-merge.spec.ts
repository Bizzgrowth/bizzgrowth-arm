import type { Page } from '@playwright/test'
import { WEB_URL } from '../stack/stack'
import { expect, loginApi, test, uniq } from './support/fixtures'

/*
 * Unir dos clientes desde el detalle del lead: SOLO administradores. Paso 1 buscar al
 * otro, paso 2 vista previa + confirmación explícita; el que se une deja de existir (mismo 404
 * que uno inexistente) y queda en "Canales unidos". El asesor no ve el botón y la API se lo niega.
 */

const headers = { Origin: WEB_URL }

async function createLead(page: Page, name: string, phone: string): Promise<string> {
  const res = await page.request.post('/api/v1/leads', {
    headers,
    data: { name, phone, dataAuthorization: true },
  })
  expect(res.status(), await res.text()).toBe(201)
  return ((await res.json()) as { data: { id: string } }).data.id
}

const phoneOf = (n: number) => `+573${String(Date.now() + n).slice(-9)}`

test('el administrador une dos clientes desde el detalle', async ({ page }) => {
  await loginApi(page, 'andina', 'admin')
  const tag = uniq('Unión')
  const keepName = `${tag} WhatsApp`
  const goneName = `${tag} Instagram`
  const keepId = await createLead(page, keepName, phoneOf(1))
  const goneId = await createLead(page, goneName, phoneOf(2))

  await page.goto(`/leads/${keepId}`)
  await expect(page.getByRole('heading', { level: 1, name: keepName })).toBeVisible()
  await page.getByRole('button', { name: 'Unir con otro' }).click()

  const dialog = page.getByRole('dialog', { name: 'Unir con otro cliente' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('¿Con qué cliente lo unes?').fill(goneName)
  const candidates = dialog.getByRole('list', { name: 'Clientes' })
  await candidates.getByRole('button', { name: new RegExp(goneName) }).click()

  // Vista previa: cuál se conserva y cuál desaparece; sin confirmar no se puede unir.
  await expect(dialog.getByText('Se conserva', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Se une y desaparece', { exact: true })).toBeVisible()
  const submit = dialog.getByRole('button', { name: 'Unir clientes' })
  await expect(submit).toBeDisabled()
  await dialog.getByRole('checkbox', { name: /Son la misma persona/ }).check()
  await submit.click()

  await expect(dialog).toBeHidden()
  await expect(page.getByText(/Clientes unidos/).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Canales unidos' })).toBeVisible()

  // El que se unió ya no existe (mismo 404 que uno inexistente).
  const gone = await page.request.get(`/api/v1/leads/${goneId}`, { headers })
  expect(gone.status()).toBe(404)
  const kept = await page.request.get(`/api/v1/leads/${keepId}`, { headers })
  expect(kept.status()).toBe(200)
})

test('el asesor no puede unir clientes (ni en la interfaz ni por la API)', async ({
  page,
  browser,
}) => {
  const adminCtx = await browser.newContext()
  const admin = await adminCtx.newPage()
  await loginApi(admin, 'andina', 'admin')
  const tag = uniq('Sin permiso')
  const aId = await createLead(admin, `${tag} A`, phoneOf(3))
  const bId = await createLead(admin, `${tag} B`, phoneOf(4))
  await adminCtx.close()

  await loginApi(page, 'andina', 'agent')
  await page.goto(`/leads/${aId}`)
  await expect(page.getByRole('heading', { level: 1, name: `${tag} A` })).toBeVisible()
  // El asesor sí edita (el detalle cargó con sus acciones), pero no une.
  await expect(page.getByRole('link', { name: 'Editar', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Unir con otro' })).toHaveCount(0)

  const res = await page.request.post(`/api/v1/leads/${aId}/merge`, {
    headers,
    data: { sourceLeadId: bId, confirm: true },
  })
  expect([403, 404]).toContain(res.status())
  // Nada cambió: los dos siguen existiendo.
  for (const id of [aId, bId]) {
    expect((await page.request.get(`/api/v1/leads/${id}`, { headers })).status()).toBe(200)
  }
})

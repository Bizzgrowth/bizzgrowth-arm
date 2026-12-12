import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { ROOT } from '../stack/stack'
import { apiGet, expect, loginApi, test, uniq } from './support/fixtures'
import { portal } from './support/portal'

/*
 * Flujos de escritura del panel (admin de Andina): propiedad con foto (subida reanudable tus),
 * paso a "vendida" → desaparece del portal público; lead; cita; escalación con adjunto.
 * Cada prueba crea sus propios datos con nombre único (la base es la del seed).
 */

const PHOTO = path.join(ROOT, 'apps/api/src/db/seed/assets/apartamento-balcon-01.webp')
const ATTACHMENT = path.join(ROOT, 'apps/api/src/db/seed/assets/apartamento-balcon-02.webp')

/** Elige un archivo con el diálogo nativo que abre `trigger` (sin tocar el input oculto). */
async function pickFile(page: Page, trigger: Locator, file: string) {
  const chooser = page.waitForEvent('filechooser')
  await trigger.click()
  await (await chooser).setFiles(file)
}

/** Teléfono móvil colombiano único (10 dígitos que empiezan por 3). */
const uniquePhone = () => `3${String(Date.now()).slice(-9)}`

test.describe('CRUD del panel (admin)', () => {
  test.beforeEach(async ({ page }) => {
    await loginApi(page, 'andina', 'admin')
  })

  test('propiedad con foto: crear, editar a vendida (sale del portal) y eliminar', async ({
    page,
  }) => {
    const title = uniq('Casa E2E')
    await page.goto('/properties/new')
    await page.getByRole('textbox', { name: 'Título' }).fill(title)
    await page.getByRole('combobox', { name: 'Tipo de inmueble' }).click()
    await page.getByRole('option', { name: 'Casa', exact: true }).click()
    await page.getByRole('textbox', { name: 'Precio de venta' }).fill('350000000')
    await page.getByRole('combobox', { name: 'Ciudad' }).fill('Medellín')
    await page.getByRole('textbox', { name: 'Departamento' }).fill('Antioquia')
    await page.getByRole('textbox', { name: 'Zona o barrio' }).fill('Laureles')
    await page.getByRole('spinbutton', { name: 'Habitaciones' }).fill('3')
    await page.getByRole('spinbutton', { name: 'Baños' }).fill('2')

    // Foto: clic en la zona "Arrastra fotos y videos…" y se elige el archivo (como un usuario).
    await pickFile(
      page,
      page.getByText('Arrastra fotos y videos aquí o haz clic para elegir'),
      PHOTO,
    )
    const photos = page.getByRole('list', { name: 'Fotos cargadas' })
    await expect(photos.getByRole('listitem')).toHaveCount(1, { timeout: 30_000 })

    await page.getByRole('button', { name: 'Crear propiedad' }).click()
    await page.waitForURL(/\/properties\/[0-9a-f-]{36}$/)
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()
    const id = page.url().split('/').pop() ?? ''

    // La foto quedó asociada a la propiedad (la conversión la hace el servicio media).
    const detail = await apiGet<{ images: string[]; media?: unknown[]; status: string }>(
      page,
      `/v1/properties/${id}`,
    )
    expect(detail.status).toBe('active')
    expect(detail.images.length + (detail.media?.length ?? 0)).toBeGreaterThan(0)

    // Activa → aparece en el portal público.
    const anon = await page.context().browser()?.newContext()
    if (!anon) throw new Error('sin navegador')
    const pub = await anon.newPage()
    await portal.search(pub, title)
    await expect(portal.result(pub, title)).toBeVisible()

    // Editar: estado → Vendida.
    await page.getByRole('link', { name: 'Editar' }).click()
    await page.getByRole('combobox', { name: 'Estado' }).click()
    await page.getByRole('option', { name: 'Vendida' }).click()
    await page.getByRole('button', { name: /Guardar/ }).click()
    await page.waitForURL(new RegExp(`/properties/${id}$`))
    await expect
      .poll(async () => (await apiGet<{ status: string }>(page, `/v1/properties/${id}`)).status)
      .toBe('sold')

    // Vendida → ya no está en el portal para un visitante nuevo (ni en la búsqueda ni por su
    // ficha). Mismo navegador: las respuestas públicas se cachean 30 s (+30 s SWR) por diseño.
    await anon.close()
    const fresh = await page.context().browser()?.newContext()
    if (!fresh) throw new Error('sin navegador')
    const visitor = await fresh.newPage()
    await portal.search(visitor, title)
    await expect(portal.results(visitor)).toBeVisible()
    await expect(portal.result(visitor, title)).toHaveCount(0)
    const res = await visitor.request.get(`/api/public/catalog/andina-propiedades/properties/${id}`)
    expect(res.status()).toBe(404)
    await fresh.close()

    // Eliminar.
    await page.getByRole('button', { name: 'Más acciones' }).click()
    await page.getByRole('menuitem', { name: 'Eliminar' }).click()
    await page
      .getByRole('dialog', { name: '¿Eliminar esta propiedad?' })
      .getByRole('button', { name: 'Eliminar' })
      .click()
    await page.waitForURL(/\/properties$/)
    const gone = await page.request.get(`/api/v1/properties/${id}`)
    expect(gone.status()).toBe(404)
  })

  test('lead: crear y abrir su ficha', async ({ page }) => {
    const name = uniq('Lead E2E')
    await page.goto('/leads/new')
    await page.getByRole('textbox', { name: 'Teléfono' }).fill(uniquePhone())
    await page.getByLabel('Nombre').fill(name)
    // la autorización del titular es obligatoria al crear un lead a mano.
    await page.getByRole('checkbox', { name: /Tengo la autorización del titular/ }).check()
    await page.getByRole('button', { name: 'Crear lead' }).click()
    await page.waitForURL(/\/leads\/[0-9a-f-]{36}/)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    const id = page.url().match(/leads\/([0-9a-f-]{36})/)?.[1] ?? ''
    const lead = await apiGet<{ name: string; status: string }>(page, `/v1/leads/${id}`)
    expect(lead).toMatchObject({ name, status: 'new' })
  })

  test('cita: agendar una visita para un lead', async ({ page }) => {
    await page.goto('/appointments/new')
    await page.getByLabel('Cliente (lead)').click()
    await page.getByRole('option').first().click()
    // Primer día habilitado del calendario y primera hora disponible.
    await page
      .getByRole('group', { name: 'Elegir día' })
      .getByRole('button', { disabled: false })
      .nth(2)
      .click()
    const slot = page
      .getByRole('group', { name: 'Elegir hora' })
      .getByRole('button', { disabled: false })
      .first()
    await slot.click()
    await page.getByRole('button', { name: /Agendar|Crear cita/ }).click()
    await page.waitForURL(/\/appointments\/[0-9a-f-]{36}/)
    const id = page.url().match(/appointments\/([0-9a-f-]{36})/)?.[1] ?? ''
    const appt = await apiGet<{ status: string }>(page, `/v1/appointments/${id}`)
    expect(['scheduled', 'pending_approval', 'confirmed']).toContain(appt.status)
  })

  test('escalación con adjunto', async ({ page }) => {
    const reason = uniq('Escalación E2E')
    await page.goto('/escalations')
    await page.getByRole('button', { name: 'Nueva escalación' }).click()
    const dialog = page.getByRole('dialog')
    // El selector de inmueble no tiene nombre accesible (su etiqueta no está asociada): ver QA.md.
    await dialog.getByRole('combobox', { name: 'Inmueble' }).click()
    await page.getByRole('option').first().click()
    await dialog.getByLabel('¿Qué pasó?').fill(reason)
    await pickFile(
      page,
      dialog.getByText('Arrastra fotos del problema o haz clic para elegirlas'),
      ATTACHMENT,
    )
    await expect(
      dialog.getByRole('list', { name: 'Archivos para adjuntar' }).getByRole('listitem'),
    ).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Crear y subir 1 archivo' }).click()
    // Al crearla abre su detalle.
    await page.waitForURL(/\/escalations\/[0-9a-f-]{36}/)
    await expect(page.getByRole('heading', { level: 1, name: reason })).toBeVisible()
    const id = page.url().match(/escalations\/([0-9a-f-]{36})/)?.[1] ?? ''
    const att = await apiGet<{ items: { fileName: string }[] }>(
      page,
      `/v1/escalations/${id}/attachments`,
    )
    expect(att.items).toHaveLength(1)
    await expect(page.getByRole('heading', { name: 'Adjuntos' })).toBeVisible()
    // Y aparece en el listado.
    await page.getByRole('link', { name: 'Escalaciones' }).first().click()
    await expect(page.getByRole('link', { name: new RegExp(reason) })).toBeVisible()
  })
})

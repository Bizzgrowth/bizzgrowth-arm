import { PAST_OPEN_APPOINTMENTS } from '../stack/appointments-data'
import { expect, loginApi, test } from './support/fixtures'

/*
 * Citas: aviso de visitas de días anteriores que siguen sin resultado, «Revisarlas» y el
 * selector «Próximas · Anteriores · Todas». La API no admite citas en el pasado, así que las 2
 * pasadas abiertas (agendada y confirmada) las siembra el stack en Caribe Hogar
 * (`stack/appointments-seed.ts`). La prueba no las modifica: se puede repetir.
 */

const PENDING = PAST_OPEN_APPOINTMENTS.items.length

test.describe('citas: visitas pasadas sin resultado', () => {
  test('aviso → «Revisarlas» filtra las anteriores sin resultado; el selector cambia la lista', async ({
    page,
  }) => {
    await loginApi(page, 'caribe', 'admin')
    await page.goto('/appointments')
    const main = page.getByRole('main')
    const notice = main.getByRole('status', { name: 'Visitas sin resultado' })
    await expect(notice).toContainText(`${PENDING} visitas de días anteriores siguen sin resultado`)

    const when = main.getByRole('radiogroup', { name: 'Qué citas mostrar' })
    await expect(when.getByRole('radio', { name: 'Próximas' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    // Próximas: ninguna "Sin resultado" (son de hoy en adelante).
    await expect(main.getByRole('article').first()).toBeVisible()
    await expect(main.getByText('Sin resultado', { exact: true })).toHaveCount(0)

    await notice.getByRole('button', { name: 'Revisarlas' }).click()
    await page.waitForURL((u) => u.searchParams.get('when') === 'past')
    // El router serializa la lista de estados como JSON (`["scheduled","confirmed"]`).
    const status = JSON.parse(new URL(page.url()).searchParams.get('status') ?? '[]') as string[]
    expect(status.sort()).toEqual(['confirmed', 'scheduled'])
    await expect(when.getByRole('radio', { name: 'Anteriores' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    // Con el filtro puesto el aviso no se repite encima de su propia lista.
    await expect(notice).toHaveCount(0)
    await expect(main.getByRole('article')).toHaveCount(PENDING)
    await expect(main.getByText('Sin resultado', { exact: true })).toHaveCount(PENDING)

    // «Todas» (sin quitar el filtro de estado): las pasadas sin resultado y las próximas abiertas.
    await when.getByRole('radio', { name: 'Todas' }).click()
    await page.waitForURL((u) => u.searchParams.get('when') === 'all')
    await expect(main.getByText('Sin resultado', { exact: true })).toHaveCount(PENDING)
    // `count()` no espera: se espera a que la lista de «Todas» termine de cargar (si no, a veces
    // cuenta todavía las 2 anteriores mientras llega la respuesta).
    await expect.poll(() => main.getByRole('article').count()).toBeGreaterThan(PENDING)
    const all = await main.getByRole('article').count()

    // «Próximas»: solo las de hoy en adelante.
    await when.getByRole('radio', { name: 'Próximas' }).click()
    await page.waitForURL((u) => !u.searchParams.has('when'))
    await expect(main.getByRole('article')).toHaveCount(all - PENDING)
    await expect(main.getByText('Sin resultado', { exact: true })).toHaveCount(0)
  })

  test('la otra inmobiliaria no ve el aviso (las visitas son de Caribe)', async ({ page }) => {
    await loginApi(page, 'andina', 'admin')
    await page.goto('/appointments')
    await expect(
      page.getByRole('main').getByRole('radiogroup', { name: 'Qué citas mostrar' }),
    ).toBeVisible()
    await expect(page.getByRole('status', { name: 'Visitas sin resultado' })).toHaveCount(0)
  })
})

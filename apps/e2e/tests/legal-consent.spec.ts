import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { portal } from './support/portal'

/*
 * Textos legales y contacto público en el portal, de punta a punta:
 *  - las 4 páginas legales se abren desde el pie del portal y las del panel desde el login;
 *  - «Publica con nosotros» pide la casilla de autorización (nunca premarcada);
 *  - la ficha pública ofrece «Agendar visita por WhatsApp» con el inmueble citado y, desde,
 *    ningún formulario de contacto.
 */

const LEGAL = [
  { link: 'Política de datos personales', h1: 'Política de tratamiento de datos personales' },
  { link: 'Aviso de privacidad', h1: 'Aviso de privacidad' },
  { link: 'Términos y condiciones', h1: 'Términos y condiciones de uso' },
  {
    link: 'Transmisión de datos (inmobiliarias)',
    h1: 'Contrato de transmisión de datos personales',
  },
]

const legalH1 = (page: Page, name: string) =>
  page.getByRole('heading', { level: 1, name, exact: true })

test.describe('páginas legales', () => {
  test('el pie del portal enlaza los 4 documentos y cada uno abre su página', async ({ page }) => {
    for (const doc of LEGAL) {
      await page.goto('/')
      const footer = page.getByRole('navigation', { name: 'Información legal' })
      await footer.getByRole('link', { name: doc.link, exact: true }).click()
      await expect(legalH1(page, doc.h1)).toBeVisible()
      // Documentos vigentes (826542e0): ya no llevan el aviso de borrador.
      await expect(page.getByText(/pendiente de revisión legal/i)).toHaveCount(0)
    }
  })

  test('el login enlaza términos, política y aviso de privacidad', async ({ page }) => {
    const links = [
      { link: 'Términos', h1: 'Términos y condiciones de uso' },
      { link: 'Datos personales', h1: 'Política de tratamiento de datos personales' },
      { link: 'Aviso de privacidad', h1: 'Aviso de privacidad' },
    ]
    for (const l of links) {
      await page.goto('/login')
      await page.getByRole('contentinfo').getByRole('link', { name: l.link, exact: true }).click()
      await expect(legalH1(page, l.h1)).toBeVisible()
    }
  })

  test('"Publica con nosotros" (antes /register) pide la autorización sin marcar', async ({
    page,
  }) => {
    await page.goto('/register')
    await page.waitForURL(/\/publica-con-nosotros/)
    const box = page.getByRole('checkbox', {
      name: 'Autorizo el tratamiento de mis datos personales',
    })
    await expect(box).toBeVisible()
    await expect(box).not.toBeChecked()
  })
})

async function openFicha(page: Page) {
  await portal.search(page, 'Riomar')
  await portal.result(page, 'Apartamento en Riomar').click()
  await page.waitForURL(/\/p\/caribe-hogar\/propiedades\/[0-9a-f-]{36}/)
  await expect(page.getByRole('heading', { level: 1, name: 'Apartamento en Riomar' })).toBeVisible()
}

test.describe('ficha pública: contacto', () => {
  test('«Agendar visita por WhatsApp» con el inmueble en el mensaje; sin formularios', async ({
    page,
  }) => {
    await openFicha(page)
    const wa = portal.whatsappVisit(page)
    await expect(wa).toBeVisible()
    const href = (await wa.getAttribute('href')) ?? ''
    expect(href).toMatch(/^https:\/\/wa\.me\/57\d{10}\?text=/)
    expect(decodeURIComponent(href)).toContain('Apartamento en Riomar')
    // la ficha ya no recoge datos (ni casilla de autorización ni campos).
    await expect(portal.contactAside(page).getByRole('checkbox')).toHaveCount(0)
    await expect(portal.contactAside(page).getByRole('textbox')).toHaveCount(0)
  })
})

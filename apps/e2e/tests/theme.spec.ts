import { expect, loginApi, test } from './support/fixtures'

/*
 * Tema del panel (decisión del usuario): la página se ve IGUAL en todos los equipos.
 * Sin elección guardada es SIEMPRE clara, aunque el sistema esté en oscuro; el oscuro y «Sistema»
 * solo por elección manual (Preferencias), que se recuerda. «Sistema» sí sigue al sistema en vivo.
 */

const isDark = /(^|\s)dark(\s|$)/

test.describe('tema del panel', () => {
  test('sin elección es claro aunque el sistema esté en oscuro', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await loginApi(page, 'andina', 'admin')
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('html')).not.toHaveClass(isDark)

    // Cambiar el sistema con la página abierta tampoco lo cambia.
    await page.emulateMedia({ colorScheme: 'light' })
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).not.toHaveClass(isDark)
  })

  test('sistema claro: el panel abre claro', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await loginApi(page, 'andina', 'admin')
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('html')).not.toHaveClass(isDark)
  })

  test('la elección manual manda y se recuerda; «Sistema» sigue al sistema', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await loginApi(page, 'andina', 'admin')
    await page.goto('/mi-cuenta?tab=preferences')
    const themes = page.getByRole('radiogroup', { name: 'Tema' })
    await expect(themes.getByRole('radio', { name: /Claro/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await expect(page.locator('html')).not.toHaveClass(isDark)

    // Elegir oscuro a mano.
    await themes.getByRole('radio', { name: /Oscuro/ }).click()
    await expect(page.locator('html')).toHaveClass(isDark)
    expect(await page.evaluate(() => localStorage.getItem('inmo-theme'))).toBe('dark')

    // Recargar no la pierde (theme-init.js antes de pintar), aunque el sistema pase a claro.
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.reload()
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    await expect(page.locator('html')).toHaveClass(isDark)

    // «Sistema» sigue la preferencia del navegador, también en vivo.
    await page
      .getByRole('radiogroup', { name: 'Tema' })
      .getByRole('radio', { name: /Sistema/ })
      .click()
    await expect(page.locator('html')).not.toHaveClass(isDark)
    expect(await page.evaluate(() => localStorage.getItem('inmo-theme'))).toBe('system')
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveClass(isDark)

    // Volver a «Claro» deja el panel claro aunque el sistema siga oscuro.
    await page
      .getByRole('radiogroup', { name: 'Tema' })
      .getByRole('radio', { name: /Claro/ })
      .click()
    await expect(page.locator('html')).not.toHaveClass(isDark)
  })
})

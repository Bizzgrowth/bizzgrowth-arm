import { defineConfig, devices } from '@playwright/test'
import { WEB_URL } from './stack/stack'

/*
 * E2E multi-tenant (7.1). `npm run e2e` (raíz) levanta el stack aislado `inmo-e2e`, corre los
 * flujos y lo baja. Captura de pantalla y traza en cada fallo (`apps/e2e/test-results/`).
 * Chromium: el de esta versión de Playwright (`npx playwright install chromium` si falta) o el
 * ejecutable de E2E_CHROMIUM_PATH.
 */
const executablePath = process.env.E2E_CHROMIUM_PATH || undefined

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  globalSetup: './stack/global-setup.ts',
  globalTeardown: './stack/global-teardown.ts',
  // Las pruebas comparten la base sembrada: en serie y sin reintentos que oculten fallos.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: WEB_URL,
    locale: 'es-CO',
    timezoneId: 'America/Bogota',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    // Sin Service Worker: cada prueba ve la red real (sin caché offline entre pruebas).
    serviceWorkers: 'block',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
})

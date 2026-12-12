import { appendFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

/*
 * Accesibilidad con axe-core: WCAG 2.2 A/AA + buenas prácticas (landmarks, orden de
 * encabezados, target-size). Bloquean las violaciones SERIAS y CRÍTICAS; las moderadas y
 * menores se reportan (A11Y_REPORT=<archivo> guarda todas en JSON por líneas para revisarlas).
 */
export const A11Y_TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
] as const

const BLOCKING = new Set(['serious', 'critical'])

export type Theme = 'light' | 'dark'

/** Fija el tema del panel antes de cargar (misma clave que src/lib/theme.ts). */
export async function useTheme(page: Page, theme: Theme) {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('inmo-theme', t)
    } catch {
      // sin almacenamiento
    }
  }, theme)
}

/** Espera a que la vista termine de cargar (sin esqueletos ni animaciones de entrada). */
export async function settle(page: Page) {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  // Cargas en curso y esqueletos: se espera a que terminen, pero lo que depende del mapa o de la
  // geocodificación (apagados en E2E: "lugares cercanos") puede quedarse; no es motivo de fallo.
  await expect(page.locator('main [aria-busy="true"]'))
    .toHaveCount(0, { timeout: 6_000 })
    .catch(() => undefined)
  await expect(page.locator('main [data-slot="skeleton"]'))
    .toHaveCount(0, { timeout: 6_000 })
    .catch(() => undefined)
  await animationsDone(page)
}

/**
 * Microanimaciones de entrada (motion): con `reducedMotion` se quitan los desplazamientos pero
 * la opacidad aún se anima; axe mediría el contraste a medio camino. Se espera a que terminen.
 */
export async function animationsDone(page: Page) {
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
          .length === 0,
      undefined,
      { timeout: 4_000 },
    )
    .catch(() => undefined)
  await page.waitForTimeout(250)
}

export interface A11yIssue {
  id: string
  impact: string | null | undefined
  help: string
  targets: string[]
}

/** Pasa axe y devuelve TODAS las violaciones (y las anota en A11Y_REPORT si está definido). */
export async function scan(page: Page, label: string, include?: string): Promise<A11yIssue[]> {
  let builder = new AxeBuilder({ page }).withTags([...A11Y_TAGS])
  // El lienzo del mapa (MapLibre, sin teselas en E2E) no es contenido evaluable.
  builder = builder.exclude('.maplibregl-canvas')
  if (include) builder = builder.include(include)
  const { violations } = await builder.analyze()
  const issues = violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes
      .slice(0, 6)
      .map((n) => `${n.target.join(' ')} :: ${n.html.slice(0, 160)} :: ${n.failureSummary ?? ''}`),
  }))
  const report = process.env.A11Y_REPORT
  if (report) appendFileSync(report, `${JSON.stringify({ label, issues })}\n`)
  return issues
}

/** Falla si hay violaciones serias o críticas (con el detalle de cada una). */
export function expectNoBlocking(issues: A11yIssue[], label: string) {
  const blocking = issues
    .filter((i) => BLOCKING.has(i.impact ?? ''))
    .map((i) => `[${i.impact}] ${i.id}: ${i.help}\n    ${i.targets.join('\n    ')}`)
  expect(blocking, `violaciones serias/críticas de accesibilidad en ${label}`).toEqual([])
}

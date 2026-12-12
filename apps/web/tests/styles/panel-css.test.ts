import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SRC } from '../support/import-graph'

/*
 * CSS del panel (`styles/index.css`): Tailwind escanea solo `src/` (la detección
 * automática partía de `apps/web` y leía `tests/`, `scripts/`, `public/`…) y deja fuera lo que
 * nunca pinta. El peso del arranque lo mide el build (`build-plugins/bundle-budget.ts`).
 */

describe('CSS del panel', () => {
  const css = readFileSync(path.join(SRC, 'styles/index.css'), 'utf8')

  it('escanea solo src/', () => {
    expect(css).toMatch(/^@import "tailwindcss" source\("\.\.\/"\);$/m)
  })

  it('deja fuera los mocks de MSW, el Service Worker y la documentación', () => {
    for (const not of ['../mocks', '../sw', '../**/*.md']) {
      expect(css).toContain(`@source not "${not}";`)
    }
  })
})

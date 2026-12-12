import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { reachableFrom, SRC } from '../support/import-graph'

/*
 * presupuesto del lienzo: `@xyflow/react` (~80 KB gzip con su CSS) va SOLO en
 * el chunk diferido del lienzo de `/asistente`. Ningún import estático desde el arranque del panel
 * ni de lo público llega a él, y solo `features/assistant-config/canvas/` importa la librería.
 * (El build además mide el arranque real: `bundle-budget.ts`.)
 */

const CANVAS_DIR = 'features/assistant-config/canvas/'

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(name) ? [full] : []
  })
}

describe('lienzo del asistente fuera del arranque', () => {
  it('ni el panel ni lo público alcanzan el lienzo con imports estáticos', {
    timeout: 60_000,
  }, () => {
    const initial = reachableFrom(['main.tsx', 'public-app/main.tsx'], { dynamic: false })
    expect(initial).toContain('features/assistant-config/flow-view.tsx')
    expect(initial.filter((f) => f.startsWith(CANVAS_DIR))).toEqual([])
    // Con el diferido sí se llega: la vista «Flujo» lo carga con import().
    expect(reachableFrom(['features/assistant-config/flow-view.tsx'])).toContain(
      `${CANVAS_DIR}assistant-canvas.tsx`,
    )
  })

  it('solo los archivos del lienzo importan @xyflow/react', () => {
    const importers = sourceFiles(SRC)
      .filter((f) =>
        /from\s+['"]@xyflow\/react['"]|import\s+['"]@xyflow\/react/.test(readFileSync(f, 'utf8')),
      )
      .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
    expect(importers.length).toBeGreaterThan(0)
    expect(importers.filter((f) => !f.startsWith(CANVAS_DIR))).toEqual([])
  })
})

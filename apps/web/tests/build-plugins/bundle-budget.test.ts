import { randomBytes } from 'node:crypto'
import type { Rolldown } from 'vite'
import { describe, expect, it } from 'vitest'
import {
  BUDGET,
  budgetErrors,
  measureInitial,
  PUBLIC_BUDGET,
} from '../../build-plugins/bundle-budget'

/** Texto aleatorio (base64: gzip ≈ 75 % del tamaño real). */
const noise = (bytes: number) => randomBytes(bytes).toString('base64').slice(0, bytes)

function chunk(
  fileName: string,
  code: string,
  opts: { entry?: boolean; imports?: string[]; dynamicImports?: string[]; css?: string[] } = {},
) {
  return {
    type: 'chunk',
    fileName,
    name: fileName.replace(/^assets\/|-.*$/g, ''),
    isEntry: opts.entry ?? false,
    code,
    imports: opts.imports ?? [],
    dynamicImports: opts.dynamicImports ?? [],
    viteMetadata: { importedCss: new Set(opts.css ?? []), importedAssets: new Set() },
  }
}

function bundle(...files: object[]): Rolldown.OutputBundle {
  return Object.fromEntries(
    files.map((f) => [(f as { fileName: string }).fileName, f]),
  ) as unknown as Rolldown.OutputBundle
}

describe('presupuesto del arranque', () => {
  it('cuenta la entrada y sus imports estáticos, nunca los diferidos', () => {
    const b = bundle(
      chunk('assets/index-a.js', noise(2000), {
        entry: true,
        imports: ['assets/react-b.js'],
        dynamicImports: ['assets/mapa-c.js'],
        css: ['assets/index-a.css'],
      }),
      chunk('assets/react-b.js', noise(3000)),
      chunk('assets/mapa-c.js', noise(50_000)),
      { type: 'asset', fileName: 'assets/index-a.css', source: 'body{color:red}'.repeat(10) },
    )
    const size = measureInitial(b)
    expect(size.files.map((f) => f.file).sort()).toEqual([
      'assets/index-a.css',
      'assets/index-a.js',
      'assets/react-b.js',
    ])
    expect(size.js.raw).toBe(5000)
    expect(size.js.gzip).toBeGreaterThan(3000)
    expect(size.js.brotli).toBeGreaterThan(0)
    expect(size.css.raw).toBe(150)
    expect(budgetErrors(size)).toEqual([])
  })

  it('falla si el JS inicial supera el presupuesto y nombra los más pesados', () => {
    const over = BUDGET.jsGzipKb * 1024 * 2
    const b = bundle(
      chunk('assets/index-a.js', noise(1000), { entry: true, imports: ['assets/pesado-b.js'] }),
      chunk('assets/pesado-b.js', noise(over)),
    )
    const [error] = budgetErrors(measureInitial(b))
    expect(error).toMatch(/JS inicial .* KB gzip > presupuesto 150 KB/)
    expect(error).toContain('assets/pesado-b.js')
  })

  it('7.9: cada entrada cuenta SOLO su CSS (panel y público por separado)', () => {
    const b = bundle(
      chunk('assets/index-a.js', 'x', { entry: true, css: ['assets/index-a.css'] }),
      chunk('assets/public-b.js', 'y', { entry: true, css: ['assets/public-b.css'] }),
      { type: 'asset', fileName: 'assets/index-a.css', source: 'a{}'.repeat(100) },
      { type: 'asset', fileName: 'assets/public-b.css', source: 'b{}'.repeat(10) },
    )
    expect(measureInitial(b, 'index').css.raw).toBe(300)
    expect(measureInitial(b, 'public').css.raw).toBe(30)
    expect(measureInitial(b, 'public').files.map((f) => f.file)).not.toContain('assets/index-a.css')
  })

  it('7.9: el CSS público tiene presupuesto propio, más estricto que el del panel', () => {
    expect(PUBLIC_BUDGET.cssGzipKb).toBeLessThan(BUDGET.cssGzipKb)
    const over = PUBLIC_BUDGET.cssGzipKb * 1024 * 2
    const b = bundle(
      chunk('assets/public-b.js', 'y', { entry: true, css: ['assets/public-b.css'] }),
      { type: 'asset', fileName: 'assets/public-b.css', source: noise(over) },
    )
    const size = measureInitial(b, 'public')
    expect(budgetErrors(size, PUBLIC_BUDGET)).toEqual([
      expect.stringMatching(/CSS inicial .* KB gzip > presupuesto 22 KB/),
    ])
    // El mismo CSS cabe en el presupuesto del panel solo si es menor que 35 KB gzip.
    expect(size.css.gzip).toBeGreaterThan(PUBLIC_BUDGET.cssGzipKb * 1024)
  })

  it('ignora la entrada del Service Worker', () => {
    const b = bundle(
      chunk('assets/index-a.js', 'x', { entry: true }),
      chunk('sw.js', noise(200_000), { entry: true }),
    )
    expect(measureInitial(b).js.raw).toBe(1)
  })
})

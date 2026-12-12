import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { reachableFrom, SRC } from '../support/import-graph'

/*
 * CSS de las páginas públicas (7.9): `styles/public.css` genera SOLO las clases de los archivos
 * que declara con `@source`. Si una página pública empieza a usar un módulo que no está cubierto,
 * sus clases no tendrían regla (estilos perdidos sin error). Esta prueba recorre el grafo de
 * imports de la entrada pública (y de las páginas que el build pre-renderiza) y exige que cada
 * archivo alcanzable esté cubierto y no excluido.
 */

const STYLES = path.join(SRC, 'styles')
const css = (file: string) => readFileSync(path.join(STYLES, file), 'utf8')

function sources(text: string) {
  const include: string[] = []
  const exclude: string[] = []
  for (const m of text.matchAll(/^@source\s+(not\s+)?"([^"]+)";/gm)) {
    const rel = path
      .relative(SRC, path.resolve(STYLES, m[2] ?? ''))
      .split(path.sep)
      .join('/')
    ;(m[1] ? exclude : include).push(rel)
  }
  return { include, exclude }
}

const covers = (src: string, file: string) => file === src || file.startsWith(`${src}/`)

const PUBLIC_ENTRIES = ['public-app/main.tsx', 'public-app/static-pages.tsx']

describe('CSS público separado del panel (7.9)', () => {
  const pub = css('public.css')
  const { include, exclude } = sources(pub)
  const reachable = reachableFrom(PUBLIC_ENTRIES)

  it('Tailwind solo escanea lo declarado (source(none)) y comparte el tema con el panel', () => {
    expect(pub).toMatch(/@import "tailwindcss" source\(none\);/)
    expect(pub).toContain('@import "./theme.css";')
    // El panel escanea solo `src/` (ver panel-css.test.ts).
    expect(css('index.css')).toMatch(/@import "tailwindcss" source\("\.\.\/"\);/)
    expect(css('index.css')).toContain('@import "./theme.css";')
    expect(css('theme.css')).not.toMatch(/^@import "tailwindcss"/m)
  })

  it('sin Plus Jakarta Sans en lo público (solo Inter y Newsreader)', () => {
    expect(pub).not.toMatch(/plus-jakarta-sans/)
    expect(pub).toContain('@fontsource-variable/inter/wght.css')
    expect(pub).toContain('@fontsource-variable/newsreader/wght.css')
    expect(css('theme.css')).not.toMatch(/^@import "@fontsource/m)
  })

  it('la entrada pública importa public.css y el panel index.css', () => {
    expect(readFileSync(path.join(SRC, 'public-app/main.tsx'), 'utf8')).toContain(
      "import '@/styles/public.css'",
    )
    expect(readFileSync(path.join(SRC, 'main.tsx'), 'utf8')).toContain(
      "import './styles/index.css'",
    )
  })

  it('cada archivo que pinta lo público está cubierto por un @source y no excluido', () => {
    expect(reachable.length).toBeGreaterThan(100)
    const code = reachable.filter((f) => !f.startsWith('styles/'))
    const missing = code.filter((f) => !include.some((s) => covers(s, f)))
    const excluded = code.filter((f) => exclude.includes(f))
    expect(missing, 'añade su @source en styles/public.css').toEqual([])
    expect(excluded, 'quita su @source not de styles/public.css').toEqual([])
  })

  it('las fuentes y exclusiones apuntan a archivos que existen', () => {
    for (const s of [...include, ...exclude]) {
      expect(existsSync(path.join(SRC, s)), s).toBe(true)
    }
    for (const s of exclude)
      expect(
        include.some((i) => covers(i, s)),
        s,
      ).toBe(true)
  })
})

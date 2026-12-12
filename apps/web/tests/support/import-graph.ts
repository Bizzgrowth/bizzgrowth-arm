import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/*
 * Grafo de imports de `src/` (estáticos, dinámicos y `export … from`) a partir de unas entradas.
 * Lo usa la prueba del CSS público (7.9) para saber qué archivos pinta lo público. Resuelve el
 * alias `@/` y rutas relativas; ignora paquetes.
 */

export const SRC = path.resolve(import.meta.dirname, '../../src')

const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g
const EXTS = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']

function resolve(from: string, spec: string): string | null {
  let base: string
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec)
  else return null
  for (const ext of EXTS) {
    const file = base + ext
    if (existsSync(file) && statSync(file).isFile()) return file
  }
  return null
}

/**
 * Archivos `.ts`/`.tsx` de `src/` alcanzables desde `entries` (rutas relativas a `src/`). Con
 * `{ dynamic: false }` no se siguen los `import()` (= lo que se descarga sin diferir).
 */
export function reachableFrom(entries: string[], { dynamic = true } = {}): string[] {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file) || !file.startsWith(SRC)) return
    seen.add(file)
    if (!/\.tsx?$/.test(file)) return
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      if (!dynamic && m[2]) continue
      const spec = m[1] ?? m[2] ?? m[3]
      const next = spec ? resolve(file, spec) : null
      if (next) visit(next)
    }
  }
  for (const e of entries) visit(path.join(SRC, e))
  return (
    [...seen]
      .filter((f) => /\.tsx?$/.test(f))
      // Siempre con `/` (en Windows `path.relative` usa `\`): igual que las rutas de `@source`.
      .map((f) => path.relative(SRC, f).split(path.sep).join('/'))
      .sort()
  )
}

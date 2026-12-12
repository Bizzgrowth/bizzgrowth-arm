import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import type { Plugin, Rolldown } from 'vite'

/*
 * PRESUPUESTO del arranque (FRONTEND.md › Rendimiento). Mide lo que descarga
 * TODA visita antes de pintar: la entrada `index` + todo lo que importa de forma estática
 * (= el `<script type="module">` y los `<link rel="modulepreload">` de index.html), y su CSS.
 * Gzip nivel 9 (el `.gz` que entrega Caddy) y brotli 11 (`.br`). Si se supera, el BUILD FALLA:
 * la imagen Docker no se construye con un arranque más pesado (lo pesado va diferido).
 */

export const BUDGET = {
  /** JS inicial, KB gzip. */
  jsGzipKb: 150,
  /**
   * CSS inicial, KB gzip. 35 → 37 (2026-11-23): Tailwind genera UNA hoja para todo el panel y la
   * bandeja, Canales por bandejas y el módulo del asistente la llevaron a 35,3 KB.
   * Solo la descarga el personal que entra al panel (lo público tiene su CSS propio de 22 KB).
   * Antes 37,0 → 32,5 KB sin cambiar el límite (fuente que se incrustaba en base64
   * y respaldos de color de Lightning CSS; FRONTEND.md › Rendimiento). Bajarlo lo decide el
   * orquestador.
   */
  cssGzipKb: 37,
} as const

/**
 * Arranque de la ENTRADA PÚBLICA (portal, catálogo, ficha, legales): `public-app/main.tsx`
 * + sus imports estáticos (React, TanStack Query, el cliente HTTP y el motor de islas). Las islas
 * y las páginas van en chunks aparte. Más estricto que el del panel: es lo que paga cada visita
 * desde un celular.
 * 7.9: CSS propio (`styles/public.css`, solo las clases de lo público; bloquea el primer pintado):
 * 33,9 → 20,9 KB gzip. El presupuesto deja 1 KB de margen: si se supera, revisar qué entró en el
 * escaneo de `public.css` antes de subirlo.
 */
export const PUBLIC_BUDGET = { jsGzipKb: 90, cssGzipKb: 22 } as const

export interface InitialSize {
  files: { file: string; raw: number; gzip: number; brotli: number }[]
  js: { raw: number; gzip: number; brotli: number }
  css: { raw: number; gzip: number; brotli: number }
}

const gzipLen = (b: Uint8Array) => gzipSync(b, { level: 9 }).byteLength
const brotliLen = (b: Uint8Array) =>
  brotliCompressSync(b, {
    params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY },
  }).byteLength

/** Tamaño del arranque a partir del bundle de salida (chunks de entrada `entryName`). */
export function measureInitial(bundle: Rolldown.OutputBundle, entryName = 'index'): InitialSize {
  const seen = new Set<string>()
  const css = new Set<string>()
  const visit = (fileName: string) => {
    const f = bundle[fileName]
    if (f?.type !== 'chunk' || seen.has(fileName)) return
    seen.add(fileName)
    for (const c of f.viteMetadata?.importedCss ?? []) css.add(c)
    for (const imp of f.imports) visit(imp)
  }
  for (const f of Object.values(bundle)) {
    if (f.type === 'chunk' && f.isEntry && f.name === entryName) visit(f.fileName)
  }
  const files: InitialSize['files'] = []
  const js = { raw: 0, gzip: 0, brotli: 0 }
  const cssTotal = { raw: 0, gzip: 0, brotli: 0 }
  for (const fileName of [...seen, ...css]) {
    const f = bundle[fileName]
    if (!f) continue
    const bytes =
      f.type === 'chunk'
        ? new TextEncoder().encode(f.code)
        : typeof f.source === 'string'
          ? new TextEncoder().encode(f.source)
          : f.source
    const row = {
      file: fileName,
      raw: bytes.byteLength,
      gzip: gzipLen(bytes),
      brotli: brotliLen(bytes),
    }
    files.push(row)
    const acc = f.type === 'chunk' ? js : cssTotal
    acc.raw += row.raw
    acc.gzip += row.gzip
    acc.brotli += row.brotli
  }
  return { files, js, css: cssTotal }
}

const kb = (n: number) => (n / 1024).toFixed(1)

/** Mensajes de error si el arranque supera el presupuesto (vacío = dentro). */
export function budgetErrors(
  size: InitialSize,
  budget: { jsGzipKb: number; cssGzipKb: number } = BUDGET,
): string[] {
  const errors: string[] = []
  if (size.js.gzip > budget.jsGzipKb * 1024) {
    const top = [...size.files]
      .filter((f) => f.file.endsWith('.js'))
      .sort((a, b) => b.gzip - a.gzip)
      .slice(0, 6)
      .map((f) => `${f.file} ${kb(f.gzip)} KB`)
      .join(', ')
    errors.push(
      `JS inicial ${kb(size.js.gzip)} KB gzip > presupuesto ${budget.jsGzipKb} KB (mayores: ${top}). ` +
        'Difiere lo nuevo (import() / ruta) en vez de subir el presupuesto: FRONTEND.md › Rendimiento.',
    )
  }
  if (size.css.gzip > budget.cssGzipKb * 1024) {
    errors.push(`CSS inicial ${kb(size.css.gzip)} KB gzip > presupuesto ${budget.cssGzipKb} KB.`)
  }
  return errors
}

export function bundleBudget(): Plugin {
  return {
    name: 'inmo-bundle-budget',
    apply: (_c, env) => env.command === 'build' && !env.isSsrBuild,
    // post: después de que Vite reescriba los imports (preload-helper, mapDeps) y minifique.
    generateBundle: {
      order: 'post',
      handler(_o, bundle) {
        const errors: string[] = []
        for (const [entry, label, budget] of [
          ['index', 'arranque del panel', BUDGET],
          ['public', 'arranque público', PUBLIC_BUDGET],
        ] as const) {
          const size = measureInitial(bundle, entry)
          if (size.files.length === 0) continue
          this.info(
            `${label}: JS ${kb(size.js.gzip)} KB gzip / ${kb(size.js.brotli)} KB br ` +
              `(presupuesto ${budget.jsGzipKb}), CSS ${kb(size.css.gzip)} KB gzip / ` +
              `${kb(size.css.brotli)} KB br (presupuesto ${budget.cssGzipKb})`,
          )
          // Diagnóstico: `BUDGET_DETAIL=1 npx vite build` lista los archivos del arranque.
          if (process.env.BUDGET_DETAIL) {
            for (const f of [...size.files].sort((a, b) => b.gzip - a.gzip).slice(0, 15)) {
              this.info(`  ${kb(f.gzip)} KB gzip  ${f.file}`)
            }
          }
          errors.push(...budgetErrors(size, budget).map((e) => `${label}: ${e}`))
        }
        if (errors.length) this.error(errors.join(' | '))
      },
    },
  }
}

/*
 * Opciones del build que deciden el peso del CSS (FRONTEND.md › Rendimiento). Aparte de
 * `vite.config.ts` para poder probarlas (`tests/build-plugins/css-options.test.ts`).
 */

/**
 * Navegadores del CSS de producción: los de `es2023` en Vite con Chrome/Edge 111 y Opera 97
 * (Chromium 111), el mínimo que Tailwind 4 exige (oklch, color-mix, @property). Con `es2023`
 * (Chrome 110) Lightning CSS duplicaba cada token `oklch()` del tema con un respaldo rgb + bloque
 * `@supports (color: lab())`: ~1,6 KB gzip del arranque del panel que ningún navegador soportado
 * usaba.
 */
export const CSS_TARGET = ['chrome111', 'edge111', 'safari16.4', 'ios16.4', 'firefox146', 'opera97']

/**
 * `build.assetsInlineLimit`: las fuentes nunca se incrustan en el CSS. El subconjunto cirílico de
 * Plus Jakarta Sans pesa 1,7 KB (< 4 KB, el límite de Vite) y entraba en base64 al CSS del
 * arranque (+2,2 KB gzip) aunque solo se descarga si la página tiene texto cirílico
 * (`unicode-range`). El resto de archivos sigue el límite por defecto (`undefined`).
 */
export function assetsInlineLimit(file: string): boolean | undefined {
  return /\.(woff2?|ttf|otf)$/.test(file) ? false : undefined
}
